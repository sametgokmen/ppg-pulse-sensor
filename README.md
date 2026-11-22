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

## Schematic

![Schematic](docs/images/schematic.png)

[Full schematic (PDF)](docs/schematic.pdf)

## Simulation

![Simulation result](docs/images/simulation-results.png)

## How to Use

1. Open `hardware/ppg-pulse-sensor.kicad_pro` in KiCad 10 to view the schematic and PCB.
2. Open `simulation/kicad/ppg-pulse-sensor-sim.kicad_pro` to run the circuit simulation.
3. Open [demo/index.html](demo/index.html) in a browser to try the interactive demo.

## Future Enhancements

- Build and test the PCB
- Add RP2040 firmware
- Add real pulse measurements
- Add a display or wireless data output

## License

Hardware: [CERN-OHL-P-2.0](LICENSES/CERN-OHL-P-2.0.txt) · Code: [MIT](LICENSES/MIT.txt) · Documentation: [CC BY 4.0](LICENSES/CC-BY-4.0.txt)
