#!/usr/bin/env python3
"""Calculate how the Pico's ADC input loads PPG_OUT, for Rev B and Rev C.

Usage: python simulation/adc_loading.py [--plot docs/images/adc-loading.png]
Needs numpy, plus matplotlib for the plot. Uses ideal op amps. The results are
calculations, never hardware measurements.
"""
import sys

import numpy as np

R1, C1 = 100e3, 1e-9            # transimpedance amplifier
C2, R2 = 1e-6, 330e3            # high-pass
R3, R4, C9 = 10e3, 1e6, 10e-9   # gain stage
R_ADC = 100e3                   # RP2040 datasheet minimum ADC input impedance
REVISIONS = {"Rev B (R5 = 100 kOhm, C3 = 330 nF)": (100e3, 330e-9),
             "Rev C (R5 = 10 kOhm, C3 = 3.3 uF)": (10e3, 3.3e-6)}


def response(f, r5, c3, r_load=np.inf):
    """Transimpedance from photocurrent to PPG_OUT, in ohm."""
    s = 2j * np.pi * f
    tia = R1 / (1 + s * R1 * C1)
    highpass = s * R2 * C2 / (1 + s * R2 * C2)
    gain = 1 + (R4 / R3) / (1 + s * R4 * C9)
    lowpass = 1 / (1 + r5 / r_load + s * r5 * c3)
    return np.abs(tia * highpass * gain * lowpass)


def main():
    f = np.logspace(-2, 3, 5001)
    curves = {}
    for name, (r5, c3) in REVISIONS.items():
        free, loaded = response(f, r5, c3), response(f, r5, c3, R_ADC)
        curves[name] = free, loaded
        band = f[loaded >= loaded.max() / np.sqrt(2)]
        print(f"{name}: peak {free.max() / 1e6:.2f} -> {loaded.max() / 1e6:.2f} MOhm with ADC load "
              f"({100 * (loaded.max() / free.max() - 1):.0f} %), loaded band {band[0]:.2f} to {band[-1]:.2f} Hz")

    if "--plot" in sys.argv:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, axes = plt.subplots(1, 2, figsize=(10, 4), sharey=True)
        for ax, (name, (free, loaded)) in zip(axes, curves.items()):
            ax.semilogx(f, free / 1e6, color="0.55", linestyle="--", label="No ADC load")
            ax.semilogx(f, loaded / 1e6, color="tab:blue", linewidth=2, label="100 kOhm ADC load (worst case)")
            ax.set(title=name, xlabel="Frequency (Hz)", xlim=(0.05, 100), ylim=(0, 12))
            ax.grid(alpha=0.3)
        axes[0].set_ylabel("Transimpedance (MOhm)")
        axes[0].legend(loc="upper right", fontsize=8)
        fig.tight_layout()
        fig.savefig(sys.argv[sys.argv.index("--plot") + 1], dpi=130)


if __name__ == "__main__":
    main()
