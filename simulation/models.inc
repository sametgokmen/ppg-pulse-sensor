* Representative component models for the PPG front end.
* These are behavioral models fitted to datasheet values, not manufacturer SPICE models.

* Single-pole rail-limited op amp. gbw in Hz, rout in ohm.
.subckt opamp inp inn out vdd vss params: gbw=1e6 rout=100
Rin inp inn 1G
Eg  g 0 inp inn 1e5
Rp  g p 1k
Cp  p 0 {1e5/(2*3.14159265*1e3*gbw)}
Bo  o 0 V = max(v(vss)+0.03, min(v(vdd)-0.03, v(p)))
Ro  o out {rout}
.ends

* BSS138: Vgs(th) 0.8 / 1.3 / 1.5 V, Ciss 27 pF, Crss 6 pF (onsemi datasheet).
.model NM_TYP NMOS(LEVEL=1 VTO=1.3 KP=0.6 LAMBDA=0.02)
.model NM_MIN NMOS(LEVEL=1 VTO=0.8 KP=0.6 LAMBDA=0.02)
.model NM_MAX NMOS(LEVEL=1 VTO=1.5 KP=0.6 LAMBDA=0.02)

* APTD3216F3C-P22: Vf 1.2 V typ, 1.6 V max at 20 mA (Kingbright datasheet).
.model LED_TYP D(IS=4.7e-13 N=1.8 RS=3 CJO=20p)
.model LED_MAX D(IS=9e-17 N=1.8 RS=3 CJO=20p)
