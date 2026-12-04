"""Render the historical figure and the flow diagram for the repository."""

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

ROOT = Path(__file__).resolve().parents[1]
NAVY = "#08212d"
SEA = "#276475"
AMBER = "#a65800"
GREY = "#667682"


def backtest_figure():
    rows = json.loads((ROOT / "data/backtest.json").read_text())["series"]
    dates = [mdates.datestr2num(row["date"]) for row in rows]
    fig, axis = plt.subplots(figsize=(10.4, 5.2), layout="constrained")
    for key, name, color, weight in [
        ("unhedged", "Unhedged SOL", GREY, 1.5),
        ("converted", "Six months converted to USDC upfront", SEA, 1.6),
        ("locked", "Six-month Phoenix lock", AMBER, 2.0),
    ]:
        axis.plot(dates, [row[key] for row in rows], label=name, color=color, lw=weight)
    axis.set_title(
        "Runway of 2,411 SOL paying $10,000 a month", loc="left", fontsize=17, color=NAVY, pad=15
    )
    axis.set_ylabel("Months of payroll")
    axis.set_xlim(dates[0], dates[-1])
    axis.xaxis.set_major_locator(mdates.MonthLocator(interval=4))
    axis.xaxis.set_major_formatter(mdates.DateFormatter("%b %Y"))
    axis.grid(alpha=0.2, axis="y")
    axis.spines[["right", "top"]].set_visible(False)
    axis.legend(loc="upper right", frameon=False, fontsize=9)
    fig.savefig(ROOT / "docs/backtest.png", dpi=180, facecolor="white")
    plt.close(fig)


def architecture_figure():
    fig, axis = plt.subplots(figsize=(10.4, 3.75), layout="constrained")
    axis.set_xlim(0, 10.4)
    axis.set_ylim(0, 3.75)
    axis.axis("off")
    boxes = [
        (0.25, 2.05, 2.30, "Payroll plan", "Sizing, posted share, order floor"),
        (2.91, 2.05, 2.30, "Squads vault", "Members approve, a keeper executes"),
        (5.57, 2.05, 2.30, "Phoenix", "Half the SOL posted, bounded orders"),
        (8.23, 2.05, 1.91, "Jupiter", "Vault SOL to USDC"),
        (5.57, 0.22, 2.30, "Run record", "Signatures and balance deltas"),
    ]
    for x, y, width, title, caption in boxes:
        axis.add_patch(FancyBboxPatch((x, y), width, 1.0, boxstyle="round,pad=0.04", ec=SEA, fc="#f4f9fa"))
        axis.text(x + 0.13, y + 0.65, title, c=NAVY, weight="bold", fontsize=12)
        axis.text(x + 0.13, y + 0.23, caption, c=SEA, fontsize=8)
    for start, end in [((2.58, 2.55), (2.85, 2.55)), ((5.24, 2.55), (5.52, 2.55)), ((7.90, 2.55), (8.18, 2.55)), ((6.72, 1.98), (6.72, 1.27))]:
        axis.annotate("", xy=end, xytext=start, arrowprops={"arrowstyle": "->", "color": SEA, "lw": 1.2})
    fig.savefig(ROOT / "docs/architecture.png", dpi=180, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    backtest_figure()
    architecture_figure()
