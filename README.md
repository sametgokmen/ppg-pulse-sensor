# PPG Pulse Sensor

This project is a compact PPG pulse sensor built from discrete analog components, with a custom PCB designed in KiCad. It uses an infrared LED and a photodiode to detect the pulse from a fingertip and sends the signal to a Raspberry Pi Pico.

> Simulated design. Hardware not built yet. Not a medical device.

![PCB](docs/images/pcb-top.png)

## Features

- Reflective infrared pulse sensing
- Discrete transimpedance amplifier
- Analog high-pass and low-pass filtering
- LED driver with a 14 mA hardware current limit
- Custom 2-layer PCB (50 × 34 mm)
- SPICE simulation and interactive demo

## What Changed in Rev C

In Rev B, the output drove the Pico's ADC through 100 kΩ (R5). The RP2040 datasheet gives an ADC input impedance of only 100 kΩ minimum, so in the worst case the ADC would cut the signal by about 48 % and shift the filter. Rev C fixes this with two part values:

| Part | Rev B | Rev C |
|---|---|---|
| R5 | 100 kΩ | 10 kΩ |
| C3 | 330 nF | 3.3 µF |
| Low-pass (R5, C3) | 4.8 Hz | 4.8 Hz |
| Calculated worst-case signal loss | 48 % | 8 % |

![Effect of the ADC load in Rev B and Rev C](docs/images/adc-loading.png)

Both parts stay in 0603, so the copper is unchanged. The bare board is still marked Rev B, and the existing Gerber files remain valid.

## Hardware Components Used

| Component | Description |
|---|---|
| Raspberry Pi Pico | RP2040 board for reading the signal |
| BPW 34 S | Silicon PIN photodiode |
| APTD3216F3C-P22 | 940 nm infrared LED |
| OPA2333 | Low-offset op-amp for the amplifier stages |
| MCP6002 | Op-amp for the reference and LED driver |
| BSS138 | MOSFET for the LED driver |
| Resistors/Capacitors | Gain, filtering and decoupling |
| Custom PCB | Designed in KiCad |

Full parts list: [hardware/BOM.csv](hardware/BOM.csv)

Gerber and drill files: [hardware/gerbers.zip](hardware/gerbers.zip)

PCB layers (PDF): [docs/pcb-layers.pdf](docs/pcb-layers.pdf)

## Software Tools Used

- KiCad 10 for schematic and PCB design
- ngspice for circuit simulation
- Python for running the simulations

## Working Principle

The infrared LED shines light into the fingertip, and the photodiode measures the light that returns. Each heartbeat changes the amount of blood in the finger, which slightly changes this light. The amplifier converts the photodiode current to a voltage, the filters keep the pulse signal, and the Pico's ADC reads it.

## Connecting the Pico

| J1 pin | Signal | Raspberry Pi Pico |
|---|---|---|
| 1 | PPG | GP26 (ADC0) |
| 2 | PWM | Any PWM-capable GPIO |
| 3 | 3V3 | 3V3(OUT) |
| 4 | AGND | AGND |
| 5 | DC | GP27 (ADC1) |
| 6 | RTN | GND |

RTN is the LED return path. It must be connected to GND, otherwise the LED does not light up.

## Schematic

![Schematic](docs/images/schematic.png)

[Full schematic (PDF)](docs/schematic.pdf)

## Simulation

![Simulation result](docs/images/simulation-results.png)

The plot is from Rev B, without ADC load. R5 × C3 is the same in Rev C, so this response does not change.

## How to Use

1. Open `hardware/ppg-pulse-sensor.kicad_pro` in KiCad 10 to view the schematic and PCB.
2. Open `simulation/kicad/ppg-pulse-sensor-sim.kicad_pro` to run the circuit simulation.
3. Run `python simulation/run_all.py` for all SPICE checks (needs ngspice and numpy).
4. Run `python simulation/adc_loading.py` for the ADC load calculation (needs numpy).
5. Open [demo/index.html](demo/index.html) in a browser to try the interactive demo.

## Known Limitations

- The BPW 34 S also sees visible light. Strong room light can saturate the first amplifier, so the sensor must be covered. A photodiode with a daylight filter (such as the BPW 34 FS) is an option for a later revision.
- All values are calculated or simulated. Nothing has been measured yet.

## Future Enhancements

- Build and test the PCB
- Add RP2040 firmware
- Add real pulse measurements
- Add a display or wireless data output

## License

Hardware: [CERN-OHL-P-2.0](LICENSES/CERN-OHL-P-2.0.txt) · Code: [MIT](LICENSES/MIT.txt) · Documentation: [CC BY 4.0](LICENSES/CC-BY-4.0.txt)
