#!/usr/bin/env python3
"""Run every SPICE check for the PPG front end and compare with pass/fail limits.

Usage: python simulation/run_all.py [--plot docs/images/simulation-results.png]
Needs ngspice (ngspice_con or ngspice) on PATH. Results are simulations with
behavioral models, never hardware measurements.
"""
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SPICE = shutil.which("ngspice_con") or shutil.which("ngspice")
RESULTS = []


def check(test_id, name, value, low, high, unit):
    ok = low <= value <= high
    RESULTS.append(ok)
    print(f"{test_id:6s} {name:52s} {value:10.3f} {unit:6s} [{low:g} .. {high:g}] {'PASS' if ok else 'FAIL'}")


def netlist(name, subs=()):
    text = open(os.path.join(HERE, name), encoding="utf8").read()
    text = re.sub(r"\.control.*?\.endc\s*", "", text, flags=re.S).replace(".end\n", "")
    for pattern, new in subs:
        text, count = re.subn(pattern, new, text, flags=re.M)
        if count != 1:
            raise RuntimeError(f"pattern matched {count} times: {pattern}")
    return text


def run(work, body, control, output):
    path = os.path.join(work, "deck.cir")
    with open(path, "w", encoding="utf8") as fh:
        fh.write(f"{body}\n.control\nset filetype=ascii\n{control}\nquit\n.endc\n.end\n")
    target = os.path.join(work, output)
    if os.path.exists(target):
        os.remove(target)
    done = subprocess.run([SPICE, "-b", "deck.cir"], cwd=work, capture_output=True, text=True, timeout=180, stdin=subprocess.DEVNULL)
    if not os.path.exists(target):
        raise RuntimeError(f"ngspice produced no {output}:\n{done.stdout[-800:]}\n{done.stderr[-800:]}")
    return np.loadtxt(target)


def phase_margin(work, body):
    d = run(work, body, "ac dec 60 1 30Meg\nwrdata loop.txt v(ret)", "loop.txt")
    f, t = d[:, 0], -(d[:, 1] + 1j * d[:, 2])
    i = np.where(np.abs(t) < 1)[0][0]
    ph = np.unwrap(np.angle(t))
    ph -= 2 * np.pi * round(ph[0] / (2 * np.pi))
    return 180 + np.degrees(ph[i]), f[i]


LOOP = "Lb sense inn 1G\nCb inn inj 1G\nVinj inj 0 DC 0 AC 1\nEret ret 0 sense 0 1\n"


def frontend(work):
    d = run(work, netlist("ppg_frontend.cir"), "op\nwrdata op.txt v(vmid) v(tia_out) v(tia_dc) v(ppg_out)", "op.txt")
    d = np.atleast_2d(d)
    check("SIM-01", "VMID operating point", d[0, 1], 1.64, 1.66, "V")
    check("SIM-02", "TIA_OUT at 2 uA DC", d[0, 3], 1.84, 1.86, "V")
    check("SIM-03", "TIA_DC monitor at 2 uA DC", d[0, 5], 1.84, 1.86, "V")
    check("SIM-04", "PPG_OUT DC bias", d[0, 7], 1.60, 1.70, "V")

    d = run(work, netlist("ppg_frontend.cir"), "ac dec 200 0.01 10k\nwrdata ac.txt v(ppg_out)", "ac.txt")
    f, mag = d[:, 0], np.hypot(d[:, 1], d[:, 2])
    pk = mag.argmax()
    band = np.where(mag >= mag[pk] / math.sqrt(2))[0]
    check("SIM-05", "Peak transimpedance", mag[pk] / 1e6, 8.8, 9.4, "MOhm")
    check("SIM-06", "Lower -3 dB corner", f[band[0]], 0.35, 0.45, "Hz")
    check("SIM-07", "Upper -3 dB corner", f[band[-1]], 4.9, 5.6, "Hz")
    check("SIM-08", "Gain at 40 BPM relative to peak", 20 * np.log10(np.interp(40 / 60, f, mag) / mag[pk]), -1.5, 0, "dB")
    check("SIM-09", "Gain at 200 BPM relative to peak", 20 * np.log10(np.interp(200 / 60, f, mag) / mag[pk]), -1.5, 0, "dB")

    d = run(work, netlist("ppg_frontend.cir"), "tran 2m 14 0 2m\nwrdata tran.txt v(ppg_out)", "tran.txt")
    m = d[:, 0] >= 8
    check("SIM-10", "PPG_OUT swing, 1 % pulse on 2 uA", np.ptp(d[m, 1]), 0.15, 0.21, "Vpp")

    flick = [(r"^Iph .*$", "Iph tia_in vmid DC 2u SIN(2u 300n 100)")]
    d = run(work, netlist("ppg_frontend.cir", flick), "tran 0.2m 4 0 0.2m\nwrdata fl.txt v(gain_out)", "fl.txt")
    m = d[:, 0] >= 2
    clipped = np.mean((d[m, 1] < 0.05) | (d[m, 1] > 3.25)) * 100
    check("SIM-11", "Gain stage clipped by 300 nA of 100 Hz flicker", clipped, 0, 0.1, "%")

    for test_id, step in (("SIM-12", 1e-6), ("SIM-13", 5e-6)):
        pulse = [(r"^Iph .*$", f"Iph tia_in vmid PWL(0 2u 2 2u 2.001 {2e-6 + step})")]
        d = run(work, netlist("ppg_frontend.cir", pulse), "tran 2m 8 0 2m\nwrdata st.txt v(gain_out)", "st.txt")
        after = d[:, 0] > 2.001
        sat = (d[:, 1] < 0.05) | (d[:, 1] > 3.25)
        last = d[after & sat, 0]
        limit = 1.0 if step < 2e-6 else 1.6
        check(test_id, f"Saturation time after {step * 1e6:.0f} uA step", (last.max() - 2.0) if len(last) else 0, 0, limit, "s")


def adc_load(work):
    load = [(r"^C3 .*$", "C3 ppg_out 0 3.3u\nRadc ppg_out 0 100k")]
    d = np.atleast_2d(run(work, netlist("ppg_frontend.cir", load), "op\nwrdata opl.txt v(ppg_out)", "opl.txt"))
    check("SIM-28", "PPG_OUT DC bias, 100 kOhm ADC load", d[0, 1], 1.45, 1.55, "V")
    d = run(work, netlist("ppg_frontend.cir", load), "ac dec 200 0.01 10k\nwrdata acl.txt v(ppg_out)", "acl.txt")
    f, mag = d[:, 0], np.hypot(d[:, 1], d[:, 2])
    pk = mag.argmax()
    band = np.where(mag >= mag[pk] / math.sqrt(2))[0]
    check("SIM-29", "Peak transimpedance, 100 kOhm ADC load", mag[pk] / 1e6, 8.0, 8.7, "MOhm")
    check("SIM-30", "Upper -3 dB corner, 100 kOhm ADC load", f[band[-1]], 5.2, 5.9, "Hz")


def stability(work):
    for test_id, cd in (("SIM-14", 72), ("SIM-15", 110)):
        body = f"""* TIA loop
.include models.inc
VDD vdd 0 3.3
VM mid 0 1.65
XU mid inn out vdd 0 opamp gbw=350e3 rout=500
{LOOP}R1 sense out 100k
C1 sense out 1n
Cd sense mid {cd + 4}p
"""
        check(test_id, f"TIA phase margin, Cin = {cd + 4} pF", phase_margin(work, body)[0], 60, 180, "deg")
    body = f"""* Gain loop
.include models.inc
VDD vdd 0 3.3
VM mid 0 1.65
XU mid inn out vdd 0 opamp gbw=350e3 rout=500
{LOOP}R3 sense mid 10k
R4 sense out 1Meg
C9 sense out 10n
Cin sense mid 4p
R5 out p2 10k
C3 p2 0 3.3u
"""
    check("SIM-16", "Gain stage phase margin", phase_margin(work, body)[0], 60, 180, "deg")
    for k, rout in enumerate((100, 300, 1000)):
        body = f"""* LED loop
.include models.inc
VDD vdd 0 3.3
VCTRL ctrl 0 DC 0.658
XU ctrl inn gate vdd 0 opamp gbw=1e6 rout={rout}
{LOOP}R9 gate g 100
M1 k g sense sense NM_TYP
Cgs g sense 21p
Cgd g k 6p
R10 sense 0 47
D2 vdd k LED_TYP
"""
        check(f"SIM-{17 + k}", f"LED loop phase margin, op-amp Rout = {rout} ohm", phase_margin(work, body)[0], 60, 180, "deg")


def led(work):
    tests = 20
    for fet in ("NM_MIN", "NM_TYP", "NM_MAX"):
        for diode in ("LED_TYP", "LED_MAX"):
            subs = [(r"^VPWM .*$", "VPWM pwm 0 DC 3.3"), (r"NM_TYP", fet), (r"^D2 vdd k LED_TYP", f"D2 vdd k {diode}")]
            d = np.atleast_2d(run(work, netlist("led_driver.cir", subs), "op\nlet i_ma = -i(VDD)*1000\nwrdata i.txt i_ma", "i.txt"))
            check(f"SIM-{tests}", f"LED mA, PWM stuck high, {fet[3:]} Vth, {diode[4:]} Vf", d[0, 1], 13.6, 14.4, "mA")
            tests += 1
    d = run(work, netlist("led_driver_tran.cir"), "tran 1u 6m\nwrdata step.txt v(sense)", "step.txt")
    final = np.mean(d[d[:, 0] >= 4e-3, 1]) / 47
    check(f"SIM-{tests}", "LED step settled current", final * 1e3, 13.8, 14.2, "mA")
    check(f"SIM-{tests + 1}", "LED step overshoot", (np.max(d[:, 1]) / 47 / final - 1) * 100, 0, 5, "%")


def plot_results(work, path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    ac = run(work, netlist("ppg_frontend.cir"), "ac dec 200 0.01 1k\nwrdata ac.txt v(ppg_out)", "ac.txt")
    tr = run(work, netlist("ppg_frontend.cir"), "tran 2m 14 0 2m\nwrdata tran.txt v(ppg_out)", "tran.txt")
    fig, ax = plt.subplots(2, 1, figsize=(9, 6))
    ax[0].semilogx(ac[:, 0], np.hypot(ac[:, 1], ac[:, 2]) / 1e6)
    ax[0].set(xlabel="Frequency (Hz)", ylabel="Transimpedance (MOhm)", title="Simulated Rev C response (behavioral models)")
    m = tr[:, 0] >= 8
    ax[1].plot(tr[m, 0], tr[m, 1])
    ax[1].set(xlabel="Time (s)", ylabel="PPG_OUT (V)", title="Simulated 1 % pulse on 2 uA DC, 72 BPM")
    for a in ax:
        a.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(path, dpi=130)


def main():
    if not SPICE:
        sys.exit("ngspice not found on PATH")
    work = tempfile.mkdtemp(prefix="ppg_spice_")
    try:
        shutil.copy(os.path.join(HERE, "models.inc"), work)
        print("Simulation results with behavioral models. These are not hardware measurements.\n")
        frontend(work)
        stability(work)
        led(work)
        adc_load(work)
        if "--plot" in sys.argv:
            plot_results(work, sys.argv[sys.argv.index("--plot") + 1])
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(f"\n{sum(RESULTS)}/{len(RESULTS)} checks passed")
    return 0 if all(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
