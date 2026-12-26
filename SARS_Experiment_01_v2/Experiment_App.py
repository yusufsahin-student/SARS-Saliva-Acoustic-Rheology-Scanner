"""SARS Experiment 01 v2: NanoVNA S11 + dual NTC BLE acquisition.
The demo is explicit synthetic test data, never laboratory evidence.
Run --self-test for hardware-independent checks.
"""
from __future__ import annotations
import argparse, asyncio, csv, json, math, queue, re, statistics, struct, threading, time, uuid, webbrowser
from collections import deque
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

SERVICE = "19b10000-e8f2-537e-4f6c-d104768a1214"
CHAR = "19b10003-e8f2-537e-4f6c-d104768a1214"
PACKET = struct.Struct("<BBHIhhhhh")
INVALID = -32768
CALCULATOR = "https://kaspercalc.com/GlycerinViscosity.html"
TEMP_MAX_GAP = 2.0
LOAD_ML = 3.0
# Segur & Oberstar (1951), GPA Table 17, as tabulated by the supplied calculator.
# Data subset 0–70 °C; missing higher-temperature cells are deliberately omitted.
TABLE_T = (0,10,20,30,40,50,60,70)
TABLE = {
0:(1.792,1.308,1.005,.8007,.656,.5494,.4688,.4061),
10:(2.44,1.74,1.31,1.03,.826,.68,.575,.5),
20:(3.44,2.41,1.76,1.35,1.07,.879,.731,.635),
30:(5.14,3.49,2.5,1.87,1.46,1.16,.956,.816),
40:(8.25,5.37,3.72,2.72,2.07,1.62,1.3,1.09),
50:(14.6,9.01,6,4.21,3.1,2.37,1.86,1.53),
60:(29.9,17.4,10.8,7.19,5.08,3.76,2.85,2.29),
65:(45.7,25.3,15.2,9.85,6.8,4.89,3.66,2.91),
67:(55.5,29.9,17.7,11.3,7.73,5.5,4.09,3.23),
70:(76,38.8,22.5,14.1,9.4,6.61,4.86,3.78),
75:(132,65.2,35.5,21.2,13.6,9.25,6.61,5.01),
80:(255,116,60.1,33.9,20.8,13.6,9.42,6.94),
85:(540,223,109,58,33.5,21.2,14.2,10),
90:(1310,498,219,109,60,35.5,22.5,15.5),
91:(1590,592,259,127,68.1,39.8,25.1,17.1),
92:(1950,729,310,147,78.3,44.8,28,19),
93:(2400,860,367,172,89,51.5,31.6,21.2),
94:(2930,1040,437,202,105,58.4,35.4,23.6),
95:(3690,1270,523,237,121,67,39.9,26.4),
96:(4600,1580,624,281,142,77.8,45.4,29.7),
97:(5770,1950,765,340,166,88.9,51.9,33.6),
98:(7370,2460,939,409,196,104,59.8,38.5),
99:(9420,3090,1150,500,235,122,69.1,43.6),
100:(12070,3900,1410,612,284,142,81.3,50.6),
}


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def interp_bracket(xs, x):
    if not math.isfinite(x) or x < xs[0] or x > xs[-1]:
        raise ValueError("Reference table range exceeded")
    for i in range(len(xs)-1):
        if xs[i] <= x <= xs[i+1]:
            return i,i+1,(x-xs[i])/(xs[i+1]-xs[i])
    return len(xs)-1,len(xs)-1,0.0


def reference_viscosity(mass_pct: float, temp_c: float) -> float:
    """Log-bilinear interpolation of published table, mPa·s; not a live site query."""
    keys=sorted(TABLE)
    i,j,a=interp_bracket(keys,mass_pct)
    k,l,b=interp_bracket(TABLE_T,temp_c)
    def row(key):
        return (1-b)*math.log(TABLE[key][k])+b*math.log(TABLE[key][l])
    return math.exp((1-a)*row(keys[i])+a*row(keys[j]))


def recipe(level):
    """Nominal glycerin:water volume-part ratio; absolute sample volume cancels."""
    if not isinstance(level,int) or not 0 <= level <= 9:
        raise ValueError("Mixture must be water or 1:9–9:1")
    # Approximate pure-liquid densities at 25 C. No measured component mass or volume needed.
    glycerin_parts=level
    water_parts=10-level
    weighted_g=glycerin_parts*1.26
    weighted_w=water_parts*.997
    return dict(level=level,ratio=f"{glycerin_parts}:{water_parts}",
                nominal_glycerin_volume_pct=level*10,
                glycerol_mass_pct=100*weighted_g/(weighted_g+weighted_w),
                mass_basis="estimated from volume ratio (pure glycerin and water near 25 C)")


@dataclass(frozen=True)
class Temp:
    host_utc: str
    mono: float
    seq: int
    device_ms: int
    flags: int
    sample_c: Optional[float]
    rf_c: Optional[float]
    raw_a0: Optional[int]
    raw_a1: Optional[int]
    raw_a2: Optional[int]
    rail_v: Optional[float]

    @property
    def valid(self): return bool(self.flags & 4) and self.sample_c is not None and self.rf_c is not None


def decode_temperature(payload, *, mono=None, timestamp=None):
    if len(payload)!=PACKET.size:
        raise ValueError(f"Expected {PACKET.size} bytes, got {len(payload)}. Flash Experiment 01 firmware.")
    v,flags,seq,ms,t0,t1,a0,a1,a2=PACKET.unpack(payload)
    if v!=1: raise ValueError(f"Unknown temperature packet version {v}")
    def r(x): return None if x==INVALID else x
    return Temp(timestamp or now_iso(),time.monotonic() if mono is None else mono,seq,ms,flags,
                t0/100 if flags&1 and t0!=INVALID else None,t1/100 if flags&2 and t1!=INVALID else None,
                r(a0),r(a1),r(a2),None if a2==INVALID else a2*.000125)


class TemperatureBuffer:
    def __init__(self): self.lock=threading.Lock(); self.events=deque(maxlen=7200)
    def add(self,event):
        with self.lock:self.events.append(event)
    def latest(self):
        with self.lock:return self.events[-1] if self.events else None
    def select(self,start,end):
        with self.lock: return [t for t in self.events if start-TEMP_MAX_GAP <= t.mono <= end+TEMP_MAX_GAP]
    def clear(self):
        with self.lock:self.events.clear()


def correlate(events,start,end):
    inside=[e for e in events if start <= e.mono <= end]
    if inside:
        selected=inside; method="during sweep"
    elif events:
        nearest=min(events,key=lambda e:abs(e.mono-(start+end)/2))
        if abs(nearest.mono-(start+end)/2)<=TEMP_MAX_GAP:
            selected=[nearest];method="nearest within 2 s"
        else:selected=[];method="no nearby packets"
    else:selected=[];method="no nearby packets"
    paired=[e for e in selected if e.valid]
    # Never silently substitute an old reading for an invalid packet.
    if not selected: status="TEMP_MISSING"
    elif len(paired)!=len(selected):status="TEMP_INVALID"
    elif method.startswith("nearest"):status="TEMP_NEAR_SWEEP"
    else:status="OK"
    t0=statistics.mean(e.sample_c for e in paired) if paired and len(paired)==len(selected) else None
    t1=statistics.mean(e.rf_c for e in paired) if paired and len(paired)==len(selected) else None
    return {"sample_temp_c":t0,"rf_temp_c":t1,"temperature_status":status,"temperature_method":method,
            "temp_packet_count":len(selected),"valid_temp_packet_count":len(paired),
            "temp_max_midpoint_offset_s":max((abs(e.mono-(start+end)/2) for e in selected),default=None),
            "temp_sample_span_c":max(e.sample_c for e in paired)-min(e.sample_c for e in paired) if paired else None},selected


class BLEReader:
    def __init__(self,buffer,ui): self.buffer=buffer;self.ui=ui;self.thread=None;self.stop=threading.Event();self.connected=False
    def connect(self, target):
        if self.thread and self.thread.is_alive():return
        self.stop.clear();self.buffer.clear()
        self.thread=threading.Thread(target=self._run,args=(target,),daemon=True);self.thread.start()
    def disconnect(self):self.stop.set()
    def _run(self,target):
        try: asyncio.run(self._async(target))
        except Exception as e:self.ui.put(("ble",f"BLE: {e}"))
        finally:self.connected=False;self.ui.put(("ble_state",False))
    async def _async(self,target):
        from bleak import BleakScanner,BleakClient
        self.ui.put(("ble","Scanning for thermistor ESP32…"))
        target=target.lower().strip()
        def match(dev,ad):
            names=[(dev.name or "").lower(),(ad.local_name or "").lower(),dev.address.lower()]
            return target in names if target else SERVICE in [x.lower() for x in ad.service_uuids]
        device=await BleakScanner.find_device_by_filter(match,timeout=12)
        if not device:raise RuntimeError("Device not found. Ensure TART-TEMP is advertising and disconnect phone apps.")
        if self.stop.is_set():return
        async with BleakClient(device,timeout=15) as client:
            if not client.services.get_characteristic(CHAR):raise RuntimeError("Experiment characteristic missing. Upload the provided firmware.")
            last_error=[0.0]
            def notification(sender,data):
                try:self.buffer.add(decode_temperature(bytes(data)))
                except Exception as e:
                    if time.monotonic()-last_error[0]>2:
                        last_error[0]=time.monotonic();self.ui.put(("ble",f"Packet error: {e}"))
            await client.start_notify(CHAR,notification)
            self.connected=True;self.ui.put(("ble_state",True));self.ui.put(("ble",f"Subscribed: {device.name or device.address}"))
            while not self.stop.is_set() and client.is_connected: await asyncio.sleep(.2)
            if client.is_connected:
                await client.stop_notify(CHAR)
            self.ui.put(("ble","BLE disconnected"))


@dataclass(frozen=True)
class Point:
    hz: int
    re: float
    im: float
    @property
    def db(self): return 20*math.log10(max(math.hypot(self.re,self.im),1e-15))


def parse_scan(response,start,stop,count):
    points=[]
    for line in response.replace("\r","\n").splitlines():
        fields=line.split()
        if len(fields)!=3:continue
        try:
            hz0,re0,im0=map(float,fields)
            if not all(math.isfinite(x) for x in (hz0,re0,im0)):raise ValueError("Non-finite value")
            if abs(hz0-round(hz0))>1e-5:continue
            points.append(Point(round(hz0),re0,im0))
        except (ValueError,OverflowError):continue
    if len(points)!=count:raise ValueError(f"NanoVNA returned {len(points)} valid S11 points, expected {count}. Check firmware scan syntax and point limit. Reply: {response[:250]!r}")
    if any(a.hz>=b.hz for a,b in zip(points,points[1:])):raise ValueError("Sweep frequencies are not strictly increasing.")
    # Insist on intended endpoints; allow only tiny engineering rounding.
    if abs(points[0].hz-start)>1 or abs(points[-1].hz-stop)>1:raise ValueError("Sweep endpoints do not match requested frequencies.")
    return points


class NanoVNA:
    def __init__(self,port):self.port=port;self.ser=None;self.version="";self.did_scan=False
    def __enter__(self):
        import serial
        self.ser=serial.Serial(self.port,115200,timeout=.15,write_timeout=2)
        try:
            time.sleep(.25);self.ser.reset_input_buffer();self.ser.write(b"\r");self._read_prompt(4)
            self.version=" ".join(line.strip() for line in self.command("version",5).splitlines() if line.strip() and line.strip().lower()!="version")
            if not self.version:raise RuntimeError("Empty version response. Verify USB VNA COM port.")
            return self
        except Exception:
            self.ser.close();self.ser=None;raise
    def _read_prompt(self,timeout):
        buf=bytearray();deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            n=max(1,self.ser.in_waiting);chunk=self.ser.read(min(n,4096))
            if chunk:buf.extend(chunk)
            if b"ch>" in buf:
                return bytes(buf).split(b"ch>",1)[0].decode("ascii",errors="replace")
            if len(buf)>1_000_000:raise RuntimeError("Oversized shell response")
        raise TimeoutError("No NanoVNA 'ch>' prompt. Check firmware, USB port, and close NanoVNA-Saver/serial monitor.")
    def command(self,command,timeout=8):
        self.ser.reset_input_buffer();self.ser.write((command+"\r").encode("ascii"));return self._read_prompt(timeout)
    def scan(self,start,stop,count):
        self.did_scan=True
        return parse_scan(self.command(f"scan {start} {stop} {count} 3",35),start,stop,count)
    def __exit__(self,*args):
        if self.ser:
            try:
                if self.did_scan:self.command("resume",2)
            except Exception:pass
            self.ser.close();self.ser=None


def feature(points):
    db=[p.db for p in points];i=min(range(len(points)),key=db.__getitem__)
    flags=[]
    if i in (0,len(points)-1):flags.append("DIP_AT_EDGE")
    if max(db)-db[i]<.5:flags.append("SHALLOW_OR_FLAT")
    return {"dip_hz":points[i].hz,"min_s11_db":db[i],"sweep_step_hz":statistics.median(b.hz-a.hz for a,b in zip(points,points[1:])),
            "trace_status":";".join(flags) or "OK","dip_depth_from_max_db":max(db)-db[i]}


def demo_scan(start,stop,count,level,repeat):
    # Arbitrary synthetic instrument data, NOT a glycerol or QCM physics model.
    f0=9_999_000-level*310+repeat*25
    width=650+level*110
    result=[]
    for i in range(count):
        hz=round(start+(stop-start)*i/(count-1));x=(hz-f0)/width
        z=complex(.92, .02)-complex(.76, .08)/(1+1j*x)
        result.append(Point(hz,z.real,z.imag))
    return result


def append_rows(path,rows,fields):
    if not rows:return
    new=not path.exists()
    with path.open("a",newline="",encoding="utf-8") as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction="ignore")
        if new:w.writeheader()
        w.writerows(rows)


class Session:
    def __init__(self,mode,base=None):
        self.mode=mode;root=Path(base) if base else Path(__file__).resolve().parent/"results"/mode.lower()
        self.path=root/(datetime.now().strftime("%Y%m%d_%H%M%S")+"_"+uuid.uuid4().hex[:6]);self.path.mkdir(parents=True,exist_ok=False)
        self.rows=[];self.counter=0
        metadata={"app_version":"2.0","created_utc":now_iso(),"mode":mode,"is_synthetic":mode=="DEMO","sample_load_ml":LOAD_ML,
                  "reference_url":CALCULATOR,"reference_method":"Log-bilinear interpolation of published Segur & Oberstar table, 0–70 C; not exact live calculator output", 
                  "concentration_note":"Nominal volume ratios only. Mass fraction estimated using pure glycerin 1.26 and water 0.997 g/mL near 25 C. The fixed 3 mL applied load is protocol metadata, not a recipe input or measurement column.",
                  "frequency_metric":"Grid point of minimum 20 log10 |S11|; not a fitted intrinsic crystal resonance or viscosity", 
                  "temperature_sync":"ESP32 sends both temperatures in one packet. Timestamp at host reception; average in sweep interval or nearest within 2 s. No hardware-level synchronized RF point timestamps.",
                  "calibration_note":"NanoVNA must be calibrated independently for the fixture and measurement span. Software does not calibrate or modify calibration slots."}
        (self.path/"session.json").write_text(json.dumps(metadata,indent=2),encoding="utf-8")
    def store(self,row,points,events,selected=None):
        selected=events if selected is None else selected
        selected_keys={(t.mono,t.seq) for t in selected}
        self.counter+=1;row=dict(row);row["sweep_id"]=self.counter;row["mode"]=self.mode;self.rows.append(row)
        fs=["sweep_id","mode","ratio","frequency_hz","s11_real","s11_imag","s11_db"]
        append_rows(self.path/"s11_raw.csv",[dict(sweep_id=self.counter,mode=self.mode,ratio=row["ratio"],frequency_hz=p.hz,s11_real=p.re,s11_imag=p.im,s11_db=p.db) for p in points],fs)
        temp_rows=[]
        for e in events:
            d=asdict(e);d.pop("mono");d.update(sweep_id=self.counter,mode=self.mode,ratio=row["ratio"],used_in_summary=(e.mono,e.seq) in selected_keys);temp_rows.append(d)
        append_rows(self.path/"temperature_packets.csv",temp_rows,["sweep_id","mode","ratio","host_utc","seq","device_ms","flags","sample_c","rf_c","raw_a0","raw_a1","raw_a2","rail_v","used_in_summary"])
        self.update_summary()
        return row
    def update_summary(self):
        for r in self.rows:
            # Water baseline strictly matches sweep range, point count and VNA identity.
            group=(r["start_hz"],r["stop_hz"],r["points"],r["vna_id"],r["calibration_id"])
            baseline=[x["dip_hz"] for x in self.rows if x["level"]==0 and x["trace_status"]=="OK" and (x["start_hz"],x["stop_hz"],x["points"],x["vna_id"],x["calibration_id"])==group]
            r["water_baseline_hz"]=statistics.mean(baseline) if baseline else None
            r["delta_hz_vs_water"]=r["dip_hz"]-r["water_baseline_hz"] if baseline and r["trace_status"]=="OK" else None
        if not self.rows:return
        columns=["sweep_id","mode","ratio","nominal_glycerin_volume_pct","glycerol_mass_pct","mass_basis","start_utc","end_utc","duration_s","start_hz","stop_hz","points","sweep_step_hz","dip_hz","min_s11_db","dip_depth_from_max_db","trace_status","sample_temp_c","rf_temp_c","temperature_status","temperature_method","temp_packet_count","valid_temp_packet_count","temp_max_midpoint_offset_s","temp_sample_span_c","reference_viscosity_mpa_s","reference_status","water_baseline_hz","delta_hz_vs_water","vna_id","calibration_id","repeat","notes","level"]
        temp=self.path/"summary.tmp"
        with temp.open("w",newline="",encoding="utf-8") as f:
            w=csv.DictWriter(f,fieldnames=columns,extrasaction="ignore");w.writeheader();w.writerows(self.rows)
        temp.replace(self.path/"summary.csv")
        groups={}
        for r in self.rows:
            key=(r["ratio"],r["start_hz"],r["stop_hz"],r["points"],r["vna_id"],r["calibration_id"],round(r["glycerol_mass_pct"],4))
            groups.setdefault(key,[]).append(r)
        aggregated=[]
        for key,rows in groups.items():
            good=[r for r in rows if r["trace_status"]=="OK"]
            paired=[r for r in good if r["sample_temp_c"] is not None and r["rf_temp_c"] is not None]
            def mean(key,source):
                values=[r[key] for r in source if r[key] is not None];return statistics.mean(values) if values else None
            hz=[r["dip_hz"] for r in good]
            aggregated.append(dict(mode=self.mode,ratio=key[0],start_hz=key[1],stop_hz=key[2],points=key[3],vna_id=key[4],calibration_id=key[5],glycerol_mass_pct=key[6],replicates_total=len(rows),replicates_trace_ok=len(good),replicates_temp_and_trace_ok=len(paired),mean_dip_hz=statistics.mean(hz) if hz else None,sd_dip_hz=statistics.stdev(hz) if len(hz)>1 else None,mean_min_s11_db=mean("min_s11_db",good),mean_delta_hz_vs_water=mean("delta_hz_vs_water",good),mean_sample_temp_c=mean("sample_temp_c",paired),mean_rf_temp_c=mean("rf_temp_c",paired),mean_reference_viscosity_mpa_s=mean("reference_viscosity_mpa_s",paired)))
        path=self.path/"mixture_summary.tmp"
        with path.open("w",newline="",encoding="utf-8") as f:
            w=csv.DictWriter(f,fieldnames=list(aggregated[0]));w.writeheader();w.writerows(aggregated)
        path.replace(self.path/"mixture_summary.csv")


def make_row(rec,points,events,start_mono,end_mono,start_utc,end_utc,config,vna_id,repeat):
    t,selected=correlate(events,start_mono,end_mono)
    row=dict(rec,**t,**feature(points),start_utc=start_utc,end_utc=end_utc,duration_s=end_mono-start_mono,
             start_hz=config["start"],stop_hz=config["stop"],points=config["count"],vna_id=vna_id,
             calibration_id=config["calibration_id"],repeat=repeat,notes=config["notes"],reference_viscosity_mpa_s=None)
    if t["sample_temp_c"] is None:row["reference_status"]="Unavailable: no valid temperature pair"
    else:
        try:
            row["reference_viscosity_mpa_s"]=reference_viscosity(row["glycerol_mass_pct"],t["sample_temp_c"])
            row["reference_status"]="Table interpolation estimate"
        except ValueError:row["reference_status"]="Out of reference table range (0–70 C)"
    return row,selected


class App:
    def __init__(self,root):
        import tkinter as tk
        from tkinter import ttk,messagebox
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
        self.tk=tk;self.ttk=ttk;self.messagebox=messagebox;self.root=root
        self.ui=queue.Queue();self.buffer=TemperatureBuffer();self.ble=BLEReader(self.buffer,self.ui)
        self.stop_capture=threading.Event();self.busy=False;self.session=None;self.traces={}
        self.root.title("SARS • Experiment 01 v2 | QCM & temperature")
        self.root.geometry("1390x850");self.root.minsize(1070,720)
        self.root.protocol("WM_DELETE_WINDOW",self.close)
        style=ttk.Style(root);style.theme_use("clam")
        style.configure("TFrame",background="#edf2f6");style.configure("TLabel",background="#edf2f6",foreground="#1e303b",font=("Segoe UI",10))
        style.configure("Headline.TLabel",font=("Segoe UI Semibold",20),foreground="#102b39")
        style.configure("Sub.TLabel",font=("Segoe UI",10),foreground="#526672")
        style.configure("Value.TLabel",font=("Segoe UI Semibold",13),foreground="#0e6372")
        style.configure("TLabelframe",background="#edf2f6",bordercolor="#c0ced6");style.configure("TLabelframe.Label",background="#edf2f6",foreground="#173e51",font=("Segoe UI Semibold",10))
        style.configure("TButton",font=("Segoe UI Semibold",10),padding=5)
        style.configure("Accent.TButton",background="#106a77",foreground="white",padding=9);style.map("Accent.TButton",background=[("active","#0c5360"),("disabled","#9aaeb4")])
        style.configure("TRadiobutton",background="#edf2f6",font=("Segoe UI",10));style.configure("TCheckbutton",background="#edf2f6",font=("Segoe UI",9))
        style.configure("Treeview",font=("Segoe UI",9),rowheight=25);style.configure("Treeview.Heading",font=("Segoe UI Semibold",9))
        root.configure(background="#edf2f6")
        self.mode=tk.StringVar(value="REAL");self.port=tk.StringVar();self.ble_target=tk.StringVar(value="TART-TEMP")
        self.start=tk.StringVar(value="9950000");self.stop=tk.StringVar(value="10050000");self.count=tk.StringVar(value="101");self.reps=tk.StringVar(value="3")
        self.calibration=tk.StringVar(value="cal-01");self.calibrated=tk.BooleanVar(value=False)
        self.level=tk.StringVar(value="0:10 · Pure distilled water");self.notes=tk.StringVar()
        self.ble_text=tk.StringVar(value="BLE not connected");self.vna_text=tk.StringVar(value="Choose NanoVNA COM port")
        self.temp_text=tk.StringVar(value="Sample — °C   |   RF — °C");self.adc_text=tk.StringVar(value="ADC: waiting for packets")
        self.recipe_text=tk.StringVar();self.reference_text=tk.StringVar(value="Reference viscosity appears after a valid sample temperature.")
        self.status=tk.StringVar(value="Connect instruments or select DEMO to test the workflow.");self.path_text=tk.StringVar(value="Results folder: not yet created")
        self.sample_names=["0:10 · Pure distilled water"]+[f"{n}:{10-n} · {n*10}% glycerin v/v (nominal)" for n in range(1,10)]
        outer=ttk.Frame(root,padding=16);outer.pack(fill="both",expand=True);outer.columnconfigure(1,weight=1);outer.rowconfigure(1,weight=1)
        top=ttk.Frame(outer);top.grid(row=0,column=0,columnspan=2,sticky="ew",pady=(0,12));top.columnconfigure(0,weight=1)
        ttk.Label(top,text="SARS  /  Experiment 01 v2",style="Headline.TLabel").grid(row=0,column=0,sticky="w")
        ttk.Label(top,text="10 MHz quartz crystal  •  glycerin–distilled water  •  ratio-based comparison",style="Sub.TLabel").grid(row=1,column=0,sticky="w")
        modebox=ttk.Frame(top);modebox.grid(row=0,column=1,rowspan=2,sticky="e")
        self.mode_radios=[]
        for label,value in (("Real instruments","REAL"),("DEMO (synthetic)","DEMO")):
            b=ttk.Radiobutton(modebox,text=label,variable=self.mode,value=value,command=self.mode_changed);b.pack(side="left",padx=6);self.mode_radios.append(b)
        # Scrollable controls column so the window works on 768px laptops.
        left=ttk.Frame(outer);left.grid(row=1,column=0,sticky="nsw",padx=(0,14));left.rowconfigure(0,weight=1)
        cv=tk.Canvas(left,width=365,highlightthickness=0,background="#edf2f6");cv.grid(row=0,column=0,sticky="ns")
        sb=ttk.Scrollbar(left,orient="vertical",command=cv.yview);sb.grid(row=0,column=1,sticky="ns");cv.configure(yscrollcommand=sb.set)
        controls=ttk.Frame(cv,padding=(1,0,8,0));window=cv.create_window((0,0),window=controls,anchor="nw")
        controls.bind("<Configure>",lambda e:cv.configure(scrollregion=cv.bbox("all")))
        cv.bind("<Configure>",lambda e:cv.itemconfig(window,width=e.width))
        def scroll(e):cv.yview_scroll(int(-e.delta/120),"units")
        cv.bind("<MouseWheel>",scroll);controls.bind("<MouseWheel>",scroll)
        def section(label):
            f=ttk.LabelFrame(controls,text=label,padding=9);f.pack(fill="x",pady=(0,9));f.columnconfigure(1,weight=1);return f
        def entry(f,label,var,r,width=14):
            ttk.Label(f,text=label).grid(row=r,column=0,sticky="w",pady=3,padx=(0,6));e=ttk.Entry(f,textvariable=var,width=width);e.grid(row=r,column=1,sticky="ew",pady=3);return e
        def msg(f,var,r,style="Sub.TLabel"):
            ttk.Label(f,textvariable=var,style=style,wraplength=315).grid(row=r,column=0,columnspan=2,sticky="w",pady=(4,2))
        f=section("Instruments")
        ttk.Label(f,text="NanoVNA USB").grid(row=0,column=0,sticky="w")
        self.ports=ttk.Combobox(f,textvariable=self.port,width=16);self.ports.grid(row=0,column=1,sticky="ew")
        b=ttk.Frame(f);b.grid(row=1,column=0,columnspan=2,sticky="ew",pady=4)
        ttk.Button(b,text="Refresh COM",command=self.refresh_ports).pack(side="left",fill="x",expand=True,padx=(0,3));self.testbtn=ttk.Button(b,text="Test USB",command=self.test_usb);self.testbtn.pack(side="left",fill="x",expand=True)
        msg(f,self.vna_text,2)
        entry(f,"BLE device",self.ble_target,3)
        b=ttk.Frame(f);b.grid(row=4,column=0,columnspan=2,sticky="ew",pady=4)
        self.connectbtn=ttk.Button(b,text="Connect BLE",command=self.connect_ble);self.connectbtn.pack(side="left",fill="x",expand=True,padx=(0,3))
        ttk.Button(b,text="Disconnect",command=self.ble.disconnect).pack(side="left",fill="x",expand=True)
        msg(f,self.ble_text,5);msg(f,self.temp_text,6,"Value.TLabel");msg(f,self.adc_text,7)
        f=section("Mixture ratio")
        ttk.Label(f,text="Mixture").grid(row=0,column=0,sticky="w")
        self.samplebox=ttk.Combobox(f,values=self.sample_names,textvariable=self.level,state="readonly",width=25);self.samplebox.grid(row=0,column=1,sticky="ew")
        self.samplebox.bind("<<ComboboxSelected>>",self.change_sample)
        msg(f,self.recipe_text,1,"Value.TLabel")
        msg(f,self.reference_text,2)
        ttk.Button(f,text="Open KasperCalc reference",command=lambda:webbrowser.open(CALCULATOR)).grid(row=3,column=0,columnspan=2,sticky="ew",pady=(5,0))
        f=section("S11 sweep")
        entry(f,"Start (Hz)",self.start,0);entry(f,"Stop (Hz)",self.stop,1);entry(f,"Points (2–101)",self.count,2);entry(f,"Repeats",self.reps,3)
        entry(f,"Calibration ID",self.calibration,4)
        ttk.Checkbutton(f,text="Calibrated for this fixture and span",variable=self.calibrated).grid(row=5,column=0,columnspan=2,sticky="w")
        ttk.Label(f,text="Locate the dip broadly, then narrow the span and recalibrate. Grid spacing limits the reported dip frequency.",style="Sub.TLabel",wraplength=315).grid(row=6,column=0,columnspan=2,sticky="w",pady=(3,0))
        entry(f,"Notes",self.notes,7,width=20)
        self.capturebtn=ttk.Button(f,text="Capture selected sample",style="Accent.TButton",command=self.capture);self.capturebtn.grid(row=8,column=0,columnspan=2,sticky="ew",pady=(7,3))
        b=ttk.Frame(f);b.grid(row=9,column=0,columnspan=2,sticky="ew")
        self.stopbtn=ttk.Button(b,text="Stop after sweep",command=self.stop_capture.set,state="disabled");self.stopbtn.pack(side="left",fill="x",expand=True,padx=(0,3))
        self.nextbtn=ttk.Button(b,text="Next mixture",command=self.next_mixture);self.nextbtn.pack(side="left",fill="x",expand=True)
        # Right workspace
        right=ttk.Frame(outer);right.grid(row=1,column=1,sticky="nsew");right.columnconfigure(0,weight=1);right.rowconfigure(0,weight=3);right.rowconfigure(1,weight=2)
        notebook=ttk.Notebook(right);notebook.grid(row=0,column=0,sticky="nsew",pady=(0,8))
        sweep_tab=ttk.Frame(notebook);comp_tab=ttk.Frame(notebook);notebook.add(sweep_tab,text="S11 sweep");notebook.add(comp_tab,text="Mixture comparison")
        self.fig=Figure(figsize=(7.6,3.6),dpi=100,facecolor="#ffffff");self.ax=self.fig.add_subplot(111);self.fig.subplots_adjust(left=.11,right=.97,bottom=.17,top=.9)
        self.canvas=FigureCanvasTkAgg(self.fig,master=sweep_tab);self.canvas.get_tk_widget().pack(fill="both",expand=True)
        self.cfig=Figure(figsize=(7.6,3.6),dpi=100,facecolor="#ffffff");self.cax=self.cfig.add_subplot(111);self.cfig.subplots_adjust(left=.13,right=.97,bottom=.18,top=.9)
        self.ccanvas=FigureCanvasTkAgg(self.cfig,master=comp_tab);self.ccanvas.get_tk_widget().pack(fill="both",expand=True)
        tab=ttk.LabelFrame(right,text="Recorded sweeps",padding=6);tab.grid(row=1,column=0,sticky="nsew");tab.columnconfigure(0,weight=1);tab.rowconfigure(0,weight=1)
        cols=("id","mix","sample","rf","viscosity","dip","delta","quality")
        self.table=ttk.Treeview(tab,columns=cols,show="headings",height=7)
        for col,title,width in zip(cols,("#","G:W","Sample °C","RF °C","Ref. mPa·s","S11 dip (Hz)","Δf vs water","Quality"),(45,60,82,75,95,120,100,145)):
            self.table.heading(col,text=title);self.table.column(col,width=width,minwidth=40,anchor="center",stretch=col=="quality")
        self.table.grid(row=0,column=0,sticky="nsew");ys=ttk.Scrollbar(tab,orient="vertical",command=self.table.yview);ys.grid(row=0,column=1,sticky="ns");self.table.configure(yscrollcommand=ys.set)
        xs=ttk.Scrollbar(tab,orient="horizontal",command=self.table.xview);xs.grid(row=1,column=0,sticky="ew");self.table.configure(xscrollcommand=xs.set)
        self.table.tag_configure("warn",foreground="#9b5c18");self.table.tag_configure("ok",foreground="#106a50")
        foot=ttk.Frame(outer);foot.grid(row=2,column=0,columnspan=2,sticky="ew",pady=(9,0));foot.columnconfigure(0,weight=1)
        ttk.Label(foot,textvariable=self.status,wraplength=1100).grid(row=0,column=0,sticky="w")
        ttk.Label(foot,textvariable=self.path_text,style="Sub.TLabel",wraplength=1100).grid(row=1,column=0,sticky="w")
        ttk.Button(foot,text="Open results",command=self.open_results).grid(row=0,column=1,rowspan=2,sticky="e")
        for v in (self.start,self.stop,self.count):v.trace_add("write",lambda *_:self.calibrated.set(False))
        self.refresh_ports();self.update_recipe();self.draw();self.root.after(150,self.tick)

    def current_level(self):return self.sample_names.index(self.level.get())
    def current_recipe(self):
        return recipe(self.current_level())
    def update_recipe(self):
        try:
            r=self.current_recipe();self.recipe_text.set(f"{r['ratio']} glycerin : water\n{r['nominal_glycerin_volume_pct']}% v/v  |  ~{r['glycerol_mass_pct']:.2f}% w/w")
            temp=self.buffer.latest()
            if temp and temp.valid and time.monotonic()-temp.mono<3:
                try:self.reference_text.set(f"Approx. reference: {reference_viscosity(r['glycerol_mass_pct'],temp.sample_c):.3g} mPa·s at {temp.sample_c:.2f} °C (table interpolation)")
                except ValueError:self.reference_text.set("Temperature outside reference table range (0–70 °C).")
            else:self.reference_text.set("Reference viscosity needs a valid sample temperature.")
        except Exception as e:self.recipe_text.set(f"Recipe: {e}")
    def change_sample(self,*_):
        self.update_recipe()
    def next_mixture(self):
        i=self.current_level()
        if i<9:self.level.set(self.sample_names[i+1]);self.change_sample();self.status.set("Prepare the next mixture, rinse the fixture, apply 3 mL, and wait for stabilization before capture.")
    def mode_changed(self):
        self.ble.disconnect();self.buffer.clear();self.session=None;self.traces={};self.table.delete(*self.table.get_children());self.path_text.set("Results folder: not yet created")
        self.ble_text.set("BLE not connected" if self.mode.get()=="REAL" else "DEMO: synthetic data only");self.temp_text.set("Sample — °C   |   RF — °C");self.adc_text.set("ADC: waiting for packets")
        self.status.set("DEMO generates artificial traces and temperatures, separate from real results." if self.mode.get()=="DEMO" else "REAL mode: connect the instruments.");self.draw();self.update_recipe()
    def refresh_ports(self):
        try:
            from serial.tools.list_ports import comports
            ports=list(comports());self.ports["values"]=[p.device for p in ports]
            if not self.port.get() and ports:self.port.set(ports[0].device)
            self.vna_text.set(" | ".join(f"{p.device}: {p.description}" for p in ports) or "No USB serial ports found")
        except ImportError:self.vna_text.set("pyserial missing. Start with Run_Experiment.bat.")
    def test_usb(self):
        if self.busy:return
        if self.mode.get()=="DEMO":self.vna_text.set("DEMO: no USB access");return
        port=self.port.get().strip()
        if not port:self.messagebox.showwarning("USB","Choose the NanoVNA COM port.");return
        self.set_busy(True);self.vna_text.set("Checking NanoVNA shell…")
        def work():
            try:
                with NanoVNA(port) as vna:
                    self.ui.put(("vna",f"USB OK: {vna.version[:150]}"))
            except Exception as e:self.ui.put(("vna",f"USB error: {e}"))
            finally:self.ui.put(("done",None))
        threading.Thread(target=work,daemon=True).start()
    def connect_ble(self):
        if self.mode.get()=="DEMO":self.ble_text.set("DEMO: no Bluetooth access");return
        self.ble.connect(self.ble_target.get())
    def config(self):
        start=int(self.start.get());stop=int(self.stop.get());count=int(self.count.get());reps=int(self.reps.get())
        if not 50_000<=start<stop<=900_000_000:raise ValueError("Enter increasing frequencies within 50 kHz–900 MHz.")
        if not 2<=count<=101 or stop-start<count-1:raise ValueError("Use 2–101 points and at least 1 Hz per point.")
        if not 1<=reps<=20:raise ValueError("Repeats must be 1–20.")
        cal=self.calibration.get().strip() or "unnamed"
        return dict(start=start,stop=stop,count=count,reps=reps,notes=self.notes.get(),calibration_id=cal if self.calibrated.get() else "UNVERIFIED:"+cal)
    def set_busy(self,busy):
        self.busy=busy;state="disabled" if busy else "normal"
        for b in (self.capturebtn,self.nextbtn,self.testbtn,*self.mode_radios):b.configure(state=state)
        self.stopbtn.configure(state="normal" if busy else "disabled")
        self.samplebox.configure(state="disabled" if busy else "readonly")
    def capture(self):
        if self.busy:return
        try:cfg=self.config();rec=self.current_recipe()
        except Exception as e:self.messagebox.showerror("Invalid experiment settings",str(e));return
        mode=self.mode.get();port=self.port.get().strip()
        if mode=="REAL":
            if not port:self.messagebox.showwarning("USB required","Select the NanoVNA COM port.");return
            if not self.ble.connected:
                if not self.messagebox.askyesno("Temperature unavailable","BLE is not subscribed. Capture S11 anyway and mark missing temperature?"):return
            if not self.calibrated.get():
                if not self.messagebox.askyesno("Calibration not verified","This is a preliminary instrument test. Proceed with the sweep marked UNVERIFIED?"):return
        if self.session is None or self.session.mode!=mode:
            self.session=Session(mode);self.path_text.set(f"Results: {self.session.path}")
        self.stop_capture.clear();self.set_busy(True);self.status.set(f"{mode}: capturing mixture {rec['ratio']}…")
        threading.Thread(target=self.worker,args=(cfg,rec,mode,port,self.session),daemon=True).start()
    def worker(self,cfg,rec,mode,port,session):
        def capture_one(vna,r):
            start_mono=time.monotonic();start_utc=now_iso()
            if mode=="DEMO":
                # Artificial temperatures and trace, explicitly separate from real sessions.
                t=24.5+rec["level"]*.08+r*.02
                packet=PACKET.pack(1,7,r,int(start_mono*1000)%2**32,round(t*100),round((t+.35)*100),13200,13100,26400)
                demo_event=decode_temperature(packet);self.buffer.add(demo_event);time.sleep(.35)
                points=demo_scan(cfg["start"],cfg["stop"],cfg["count"],rec["level"],r)
            else:points=vna.scan(cfg["start"],cfg["stop"],cfg["count"])
            end_mono=time.monotonic();end_utc=now_iso()
            # Allow next 1 Hz packet to arrive for short sweeps, never extrapolate farther than 2 s.
            if mode=="REAL" and not any(start_mono<=e.mono<=end_mono for e in self.buffer.select(start_mono,end_mono)):
                time.sleep(1.05)
            events=[demo_event] if mode=="DEMO" else self.buffer.select(start_mono,end_mono)
            identity="SYNTHETIC-DEMO" if mode=="DEMO" else f"{port}: {vna.version}"
            row,selected=make_row(rec,points,events,start_mono,end_mono,start_utc,end_utc,cfg,identity,r)
            stored=session.store(row,points,events,selected);self.ui.put(("result",(stored,points)))
        try:
            def run(vna):
                for r in range(1,cfg["reps"]+1):
                    if self.stop_capture.is_set():break
                    self.ui.put(("status",f"{mode} · {rec['ratio']} · sweep {r}/{cfg['reps']}"));capture_one(vna,r)
            if mode=="DEMO":run(None)
            else:
                with NanoVNA(port) as vna:
                    self.ui.put(("vna",f"USB OK: {vna.version[:120]}"));run(vna)
            self.ui.put(("status",f"{mode}: {'stopped' if self.stop_capture.is_set() else 'capture complete'}. Results saved."))
        except Exception as e:self.ui.put(("error",str(e)))
        finally:self.ui.put(("done",None))
    def update_table(self):
        self.table.delete(*self.table.get_children())
        if self.session is None:return
        def fmt(x,d=2):return "—" if x is None else f"{x:.{d}f}"
        for r in list(self.session.rows):
            quality="OK" if r["trace_status"]==r["temperature_status"]=="OK" else "/".join(x for x in (r["trace_status"],r["temperature_status"]) if x!="OK")
            self.table.insert("","end",values=(r["sweep_id"],r["ratio"],fmt(r["sample_temp_c"]),fmt(r["rf_temp_c"]),fmt(r["reference_viscosity_mpa_s"],3),r["dip_hz"],fmt(r["delta_hz_vs_water"],0),quality),tags=("ok" if quality=="OK" else "warn",))
        if self.table.get_children():self.table.see(self.table.get_children()[-1])
    def draw(self):
        self.ax.clear();self.ax.set(xlabel="Frequency (MHz)",ylabel="S11 magnitude (dB)",title="Measured reflection trace" if self.mode.get()=="REAL" else "DEMO — synthetic reflection trace");self.ax.grid(alpha=.22)
        for level,points in sorted(self.traces.items()):
            self.ax.plot([p.hz/1e6 for p in points],[p.db for p in points],label="Water" if level==0 else f"{level}:{10-level}",lw=1.5)
        if self.traces:self.ax.legend(loc="best",fontsize=8,ncol=2 if len(self.traces)>5 else 1)
        else:self.ax.text(.5,.5,"Capture pure water first",transform=self.ax.transAxes,ha="center",va="center",color="#667786")
        self.canvas.draw_idle()
        self.cax.clear();self.cax.set(xlabel="Reference dynamic viscosity (mPa·s, estimated; log scale)",ylabel="S11 dip shift vs water (Hz)",title="Comparison against water — grid-point frequency shift");self.cax.set_xscale("log");self.cax.grid(alpha=.22,which="both");self.cax.axhline(0,color="#64748b",linewidth=.7)
        valid=[] if not self.session else [r for r in list(self.session.rows) if r["delta_hz_vs_water"] is not None and r["reference_viscosity_mpa_s"] is not None]
        for level in sorted({r["level"] for r in valid}):
            rs=[r for r in valid if r["level"]==level]
            self.cax.scatter([r["reference_viscosity_mpa_s"] for r in rs],[r["delta_hz_vs_water"] for r in rs],label="Water" if level==0 else f"{level}:{10-level}",s=28)
        if valid:self.cax.legend(loc="best",fontsize=8,ncol=2 if len({r["level"] for r in valid})>5 else 1)
        else:self.cax.text(.5,.5,"Requires water baseline and valid temperatures",transform=self.cax.transAxes,ha="center",va="center",color="#667786")
        self.ccanvas.draw_idle()
    def open_results(self):
        if self.session:
            import os
            if hasattr(os,"startfile"):os.startfile(str(self.session.path))
            else:webbrowser.open(self.session.path.as_uri())
        else:self.messagebox.showinfo("Results","Capture at least one sample first.")
    def tick(self):
        while True:
            try:kind,data=self.ui.get_nowait()
            except queue.Empty:break
            if kind=="ble":self.ble_text.set(data)
            elif kind=="ble_state":pass
            elif kind=="vna":self.vna_text.set(data)
            elif kind=="status":self.status.set(data)
            elif kind=="error":self.status.set(f"Capture failed: {data}");self.messagebox.showerror("Capture failed",data)
            elif kind=="done":self.set_busy(False)
            elif kind=="result":
                row,points=data;self.traces[row["level"]]=points;self.update_table();self.draw()
        t=self.buffer.latest()
        if t:
            f=lambda v: "INVALID" if v is None else f"{v:.2f}"
            age=time.monotonic()-t.mono;prefix="STALE: " if age>3 else ""
            self.temp_text.set(f"{prefix}Sample {f(t.sample_c)} °C  |  RF {f(t.rf_c)} °C")
            volts=lambda raw:"—" if raw is None else f"{raw*.000125:.3f}"
            self.adc_text.set(f"A0 {volts(t.raw_a0)} V · A1 {volts(t.raw_a1)} V · A2 {volts(t.raw_a2)} V · flags {t.flags:03b}")
        self.update_recipe();self.root.after(200,self.tick)
    def close(self):
        if self.busy:self.messagebox.showinfo("Capture active","Click Stop after sweep and wait for acquisition to finish before closing.");return
        self.ble.disconnect();self.root.destroy()


def self_test():
    import tempfile
    assert PACKET.size==18
    p=PACKET.pack(1,7,12,12345,2500,2600,13200,13100,26400)
    t=decode_temperature(p,mono=5,timestamp="2026-12-26T00:00:00Z")
    assert t.valid and t.sample_c==25 and t.rf_c==26 and abs(t.rail_v-3.3)<1e-9
    bad=decode_temperature(PACKET.pack(1,4,13,0,INVALID,INVALID,24528,24528,24864),mono=5.1)
    assert not bad.valid and bad.sample_c is None
    assert correlate([bad],4,6)[0]["temperature_status"]=="TEMP_INVALID"
    assert correlate([t],4,6)[0]["temperature_status"]=="OK"
    assert correlate([t],6,6.5)[0]["temperature_status"]=="TEMP_NEAR_SWEEP"
    assert correlate([t],10,11)[0]["temperature_status"]=="TEMP_MISSING"
    assert abs(reference_viscosity(50,20)-6)<1e-9
    assert abs(reference_viscosity(0,20)-1.005)<1e-9
    assert recipe(0)["glycerol_mass_pct"]==0
    assert recipe(9)["ratio"]=="9:1" and recipe(9)["nominal_glycerin_volume_pct"]==90
    assert recipe(5)["glycerol_mass_pct"]>50
    for i in range(10):
        r=recipe(i)
        assert r["ratio"]==f"{i}:{10-i}" and r["nominal_glycerin_volume_pct"]==i*10
        assert abs(r["glycerol_mass_pct"]-100*(i*1.26)/(i*1.26+(10-i)*.997))<1e-9
        assert not (set(r)&{"glycerin_ml","water_ml","application_ml","glycerin_mass_g","water_mass_g"})
    pts=parse_scan("scan cmd\r\n9950000 0.5 -0.1\r\n10000000 0.1 0.0\r\n10050000 .5 .1\r\n",9950000,10050000,3)
    assert feature(pts)["dip_hz"]==10_000_000 and abs(feature(pts)["min_s11_db"]+20)<1e-9
    try:parse_scan("9950000 0.5 -0.1",9950000,10050000,3);raise AssertionError("Rejected partial sweep")
    except ValueError:pass
    with tempfile.TemporaryDirectory() as d:
        sess=Session("DEMO",d);cfg=dict(start=9950000,stop=10050000,count=101,calibration_id="demo",notes="self-test")
        for level in range(10):
            points=demo_scan(cfg['start'],cfg['stop'],cfg['count'],level,1)
            r,ev=make_row(recipe(level),points,[t],4,6,"start","end",cfg,"synthetic",1);sess.store(r,points,ev)
        assert (sess.path/"summary.csv").exists() and (sess.path/"s11_raw.csv").exists() and (sess.path/"temperature_packets.csv").exists() and (sess.path/"mixture_summary.csv").exists()
        assert len(list(csv.DictReader((sess.path/"s11_raw.csv").open())))==1010
        assert sess.rows[0]["delta_hz_vs_water"]==0 and sess.rows[2]["delta_hz_vs_water"] is not None
        metadata=json.loads((sess.path/"session.json").read_text())
        assert metadata["is_synthetic"] and metadata["app_version"]=="2.0" and metadata["sample_load_ml"]==3.0
        for name in ("summary.csv","mixture_summary.csv","s11_raw.csv","temperature_packets.csv"):
            with (sess.path/name).open() as f: headers=csv.DictReader(f).fieldnames
            assert not ({"glycerin_ml","water_ml","application_ml","glycerin_mass_g","water_mass_g","sample_load_ml"} & set(headers))
    print("PASS: packet parsing, invalid data, time association, recipes, viscosity table, S11 parsing, baseline and CSV exports")


def main():
    parser=argparse.ArgumentParser();parser.add_argument("--self-test",action="store_true");args=parser.parse_args()
    if args.self_test:self_test();return
    import tkinter as tk
    root=tk.Tk();App(root);root.mainloop()

if __name__=="__main__":main()
