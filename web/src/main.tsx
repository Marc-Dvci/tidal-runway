import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { marginAtMark, planLock } from "../../engine/planner.ts";
import type { LockDecision, LockInput, LockPlan, MarketParameters } from "../../engine/planner.ts";
import type { inspectVault } from "../../chain/vault.ts";
import "./style.css";

declare const __BALLAST_FORK__: boolean;
type WalletState = {
  baseLots: string;
  nativeSolLamports: string;
  quoteCollateral: string;
  vaultUsdc: string;
  vaultSolLamports: string;
  positionAuthority?: string;
  accruedFundingQuoteLots?: string;
};
type Receipt = { label: string; signature: string; slot: number; error: unknown; logs: string[] };
type Result = {
  receipt: Receipt;
  result: WalletState;
  entryPrice?: number;
  netDeliveredUsd?: number;
  usdcToVault?: number;
  realizedQuoteChange?: number;
};
type Plan = { input: LockInput; market: MarketParameters; decision: LockDecision };
type Team = { address: string; vault: string; threshold: number; members: string[] };
type Run = {
  actions: Record<string, Result>;
  states: { multisig: Team };
  transactions: Receipt[];
  plan?: Plan;
};
type ForkView = {
  available?: boolean;
  evidence?: Run;
  plan?: Plan;
  pending?: { action: string; approved: number[]; threshold: number };
  error?: string;
};
type Screen = "Overview" | "Connect" | "Plan lock" | "Paydays" | "Verify";

const runs = import.meta.glob<Run>("../../runs/*.json", { eager: true, import: "default" });
const replay = Object.entries(runs).sort(([a], [b]) => b.localeCompare(a))[0]?.[1];
const snapshots = import.meta.glob<{ market: MarketParameters }>("../../data/phoenix-sol-*.json", {
  eager: true,
  import: "default",
});
const snapshot = Object.entries(snapshots).sort(([a], [b]) => b.localeCompare(a))[0]?.[1]?.market;
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const usd = (value: number) => currency.format(value);
const sol = (lamports: string) => number.format(Number(lamports) / 1e9);
const label = (name: string) => name.replaceAll("-", " ").replaceAll(".", " ");
const short = (address: string) => `${address.slice(0, 7)}…${address.slice(-6)}`;
const when = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const phoenixMark = "https://perp-api.phoenix.trade/v1/market/SOL/stats/latest";

function Chart({ plan, mark, entry }: { plan: LockPlan; mark: number; entry: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [picked, setPicked] = useState<number>();
  const selected = picked ?? mark;
  const low = Math.max(1, Math.floor(entry * 0.35));
  const high = Math.ceil(Math.max(mark * 1.15, entry * 1.8));
  const runway = (price: number, hedge: boolean) =>
    (plan.collateralSol * price + (hedge ? plan.shortSol * (entry - price) : 0)) /
    (plan.requestedUsd / plan.paydays.length);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const density = Math.max(1, window.devicePixelRatio);
      canvas.width = width * density;
      canvas.height = height * density;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(density, density);
      const pad = { left: 40, right: 19, top: 26, bottom: 34 };
      const x = (p: number) => pad.left + ((width - pad.left - pad.right) * (p - low)) / (high - low);
      const ymax = Math.ceil(Math.max(runway(high, false), runway(low, true), runway(high, true)) / 6) * 6;
      const y = (m: number) => height - pad.bottom - ((height - pad.top - pad.bottom) * m) / ymax;
      ctx.font = "12px ui-monospace, monospace";
      for (let i = 0; i <= 4; i++) {
        const months = (ymax * i) / 4;
        const price = low + ((high - low) * i) / 4;
        ctx.strokeStyle = "#294757";
        ctx.beginPath();
        ctx.moveTo(pad.left, y(months));
        ctx.lineTo(width - pad.right, y(months));
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x(price), pad.top);
        ctx.lineTo(x(price), y(0));
        ctx.stroke();
        ctx.fillStyle = "#acc4d0";
        ctx.textAlign = "right";
        ctx.fillText(number.format(months), pad.left - 10, y(months) + 4);
        ctx.textAlign = i === 4 ? "right" : i === 0 ? "left" : "center";
        ctx.fillText(`$${Math.round(price)}`, x(price), height - 12);
      }
      for (const [hedge, color] of [
        [false, "#80bfce"],
        [true, "#f5b760"],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = hedge ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(x(low), y(runway(low, hedge)));
        ctx.lineTo(x(high), y(runway(high, hedge)));
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x(selected), y(runway(selected, hedge)), 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = "#d1e4ee";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(x(selected), pad.top);
      ctx.lineTo(x(selected), y(0));
      ctx.stroke();
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [plan, selected, entry, low, high]);
  return (
    <section className="chart" aria-labelledby="chart-heading">
      <div className="section-heading">
        <h2 id="chart-heading">Runway at each SOL price</h2>
        <span className="eyebrow">PAYROLL MONTHS</span>
      </div>
      <div className="legend">
        <span>With Phoenix hedge</span>
        <span>Unhedged SOL</span>
      </div>
      <canvas ref={ref} aria-hidden="true" />
      <div className="chart-controls">
        <label htmlFor="stress">
          SOL price <strong>{usd(selected)}</strong>
        </label>
        <input
          id="stress"
          type="range"
          min={low}
          max={high}
          step=".01"
          value={selected}
          onChange={(e) => setPicked(Number(e.target.value))}
        />
        <button className="text-button" onClick={() => setPicked(undefined)}>
          Use mark
        </button>
      </div>
      <p className="chart-caption">
        At this price, the locked slice covers <strong>{number.format(runway(selected, true))} months</strong>{" "}
        with the hedge and <strong>{number.format(runway(selected, false))} months</strong> unhedged, before
        fees and funding.
      </p>
    </section>
  );
}

function App() {
  const [screen, setScreen] = useState<Screen>("Overview");
  const [mode, setMode] = useState<"replay" | "fork">("replay");
  const [fork, setFork] = useState<ForkView>({});
  const [inspection, setInspection] = useState<Awaited<ReturnType<typeof inspectVault>>>();
  const [inspecting, setInspecting] = useState(false);
  const [inspectionError, setInspectionError] = useState("");
  const [live, setLive] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [member, setMember] = useState(0);
  const [delegate, setDelegate] = useState(-1);
  const [preview, setPreview] = useState<LockDecision>();
  const run = mode === "fork" ? fork.evidence : replay;
  const team = run?.states.multisig;
  const configured = run?.plan;
  const plan = configured?.decision.status === "ready" ? configured.decision : undefined;
  const opened = run?.actions.lock;
  const mark = live ?? configured?.market.mark ?? snapshot?.mark ?? 0;
  const stages = run ? Object.values(run.actions) : [];
  const pending = mode === "fork" ? fork.pending : undefined;
  const [stage, setStage] = useState(0);
  const current = mode === "fork" ? stages.at(-1) : (stages[stage] ?? opened);
  const market = configured?.market ?? snapshot;
  const source = live ? "Phoenix live mark" : "Recorded Phoenix mark";
  const entry = opened?.entryPrice ?? plan?.executionPrice;
  const activeLots = Math.abs(Number(current?.result.baseLots ?? 0));
  const markMargin =
    plan && market && entry && current
      ? marginAtMark({
          shortSol: activeLots / 10 ** market.baseLotDecimals,
          spotSol: Number(current.result.nativeSolLamports) / 1e9,
          entryPrice: entry,
          mark,
          index: mark,
          quoteCollateral: Number(current.result.quoteCollateral) / 1e6,
          funding: 0,
          spotWeight: market.spotWeight,
          positivePnlFactor: market.positivePnlFactor,
          leverage: plan.leverage,
          maintenanceFactor: market.maintenanceFactor,
        })
      : undefined;

  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const response = await fetch(phoenixMark, { signal: AbortSignal.timeout(6000) });
        const data = await response.json();
        if (
          active &&
          response.ok &&
          data.mark_price > 0 &&
          Date.now() - Number(data.timestamp_ms) < 120_000
        ) {
          setLive(data.mark_price);
        } else if (active) setLive(undefined);
      } catch {
        if (active) setLive(undefined);
      }
    };
    void read();
    const timer = setInterval(read, 20_000);
    if (__BALLAST_FORK__) {
      fetch("./api/fork/")
        .then((response) => response.json())
        .then((value) => {
          if (active) setFork(value);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  function navigate(next: Screen) {
    setMessage("");
    setScreen(next);
  }

  async function post(path: string, data?: object) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`./api/fork/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data ?? {}),
      });
      if (!response.headers.get("content-type")?.includes("application/json"))
        throw new Error("Start Tidal Runway in fork mode to use this action.");
      const result = await response.json();
      if (result.available) setFork(result);
      if (!response.ok) throw new Error(result.error);
      return result;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  async function readVault(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("address"));
    setInspecting(true);
    setInspection(undefined);
    setInspectionError("");
    try {
      const { inspectVault } = await import("../../chain/vault.ts");
      setInspection(await inspectVault(address));
    } catch (error) {
      const invalid = "Enter a Squads v4 multisig address.";
      setInspectionError(
        error instanceof Error && error.message === invalid
          ? invalid
          : "The mainnet lookup could not complete. Try again.",
      );
    } finally {
      setInspecting(false);
    }
  }

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      monthlyBurn: Number(form.get("burn")),
      months: Number(form.get("months")),
      collateralRatio: Number(form.get("ratio")),
      fundingBuffer: Number(form.get("buffer")),
      impactBps: Number(form.get("impact")),
    };
    if (mode === "fork") {
      const result = await post("plan", input);
      if (result?.plan) setPreview(result.plan.decision);
    } else if (market) {
      setPreview(
        planLock({ ...input, startAt: new Date().toISOString(), vaultSol: 100_000, vaultUsdc: 2000 }, market),
      );
    }
  }

  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="top">
        <div className="shell top-row">
          <button className="brand" onClick={() => navigate("Overview")} aria-label="Tidal Runway overview">
            <span className="symbol" aria-hidden="true" /> Tidal Runway
          </button>
          <nav aria-label="Main navigation">
            {(["Overview", "Connect", "Plan lock", "Paydays", "Verify"] as const).map((page) => (
              <button
                key={page}
                className={screen === page ? "selected" : ""}
                aria-current={screen === page ? "page" : undefined}
                onClick={() => navigate(page)}
              >
                {page}
              </button>
            ))}
          </nav>
          <button
            className="mode"
            onClick={() => {
              if (mode === "fork") {
                setMode("replay");
                navigate("Overview");
              } else navigate("Connect");
            }}
          >
            {mode === "fork" ? "Fork mode" : "Replay mode"}
          </button>
        </div>
      </header>
      <main id="content" className="shell">
        {message && (
          <p role="alert" className="feedback">
            {message}
          </p>
        )}
        {busy && (
          <p role="status" className="feedback">
            Waiting for the local fork…
          </p>
        )}
        {pending && (
          <section className="proposal">
            <div>
              <p className="eyebrow">SQUADS PROPOSAL</p>
              <h2>{label(pending.action)}</h2>
            </div>
            <p>
              <strong>
                {pending.approved.length} / {pending.threshold}
              </strong>{" "}
              approvals
            </p>
            <label>
              Sign as{" "}
              <select value={member} onChange={(e) => setMember(Number(e.target.value))}>
                {[0, 1, 2, 3, 4].map((i) => (
                  <option value={i} key={i} disabled={pending.approved.includes(i)}>
                    Member {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy || pending.approved.includes(member)}
              onClick={() => {
                void post("approve", { member }).then((view) =>
                  setMember([0, 1, 2, 3, 4].find((i) => !view?.pending?.approved.includes(i)) ?? 0),
                );
              }}
            >
              Approve
            </button>
            <button
              className="primary"
              disabled={busy || pending.approved.length < pending.threshold}
              onClick={() => {
                void post("execute").then((view) => {
                  if (view) setScreen(pending.action === "payday" ? "Paydays" : "Overview");
                });
              }}
            >
              Execute proposal
            </button>
          </section>
        )}
        {screen === "Overview" && (
          <>
            <div className="mast">
              <p className="eyebrow">
                <span className="dot" />
                {team ? "DEMO TEAM · 3 OF 5" : "SOLANA TREASURY"}
              </p>
              <h1>Dollar runway, backed by SOL.</h1>
              <p>Lock a payroll budget with a Phoenix short controlled by your Squads vault.</p>
            </div>
            {plan && entry ? (
              <>
                <div className="metrics">
                  <div>
                    <span>Payroll at entry</span>
                    <strong>{usd(plan.shortSol * entry)}</strong>
                    <small>{plan.paydays.length} scheduled months</small>
                  </div>
                  <div>
                    <span>SOL collateral</span>
                    <strong>
                      {current ? sol(current.result.nativeSolLamports) : number.format(plan.collateralSol)}{" "}
                      SOL
                    </strong>
                    <small>Accounted by Phoenix</small>
                  </div>
                  <div>
                    <span>SOL mark</span>
                    <strong>{usd(mark)}</strong>
                    <small>{source}</small>
                  </div>
                </div>
                <Chart plan={plan} entry={entry} mark={mark} />
                {mode === "replay" && stages.length > 1 && (
                  <div className="timeline" aria-label="Recorded checkpoints">
                    {stages.map((row, i) => (
                      <button
                        key={row.receipt.signature}
                        aria-pressed={i === stage}
                        onClick={() => setStage(i)}
                      >
                        {label(row.receipt.label.split(".")[0])}
                      </button>
                    ))}
                  </div>
                )}
                {markMargin && (
                  <section className="risk">
                    <div className="section-heading">
                      <h2>Phoenix position</h2>
                      <button className="text-button" onClick={() => navigate("Verify")}>
                        Verify the vote
                      </button>
                    </div>
                    <dl className="detail-grid">
                      <div>
                        <dt>Short at entry</dt>
                        <dd>{usd(entry)}</dd>
                      </div>
                      <div>
                        <dt>Unrealized PnL</dt>
                        <dd>{usd(markMargin.unrealizedUsd)}</dd>
                      </div>
                      <div>
                        <dt>Effective collateral estimate</dt>
                        <dd>{usd(markMargin.effectiveUsd)}</dd>
                      </div>
                      <div>
                        <dt>Maintenance margin</dt>
                        <dd>{usd(markMargin.maintenanceUsd)}</dd>
                      </div>
                      <div>
                        <dt>Recorded funding on open position</dt>
                        <dd>{usd(Number(current?.result.accruedFundingQuoteLots ?? 0) / 1e6)}</dd>
                      </div>
                      <div>
                        <dt>Entry upside threshold</dt>
                        <dd>{plan.upsideThreshold ? usd(plan.upsideThreshold) : "No finite threshold"}</dd>
                      </div>
                      {plan.upsideThreshold && (
                        <div>
                          <dt>Distance to entry threshold</dt>
                          <dd>{number.format((plan.upsideThreshold / mark - 1) * 100)}%</dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}
              </>
            ) : (
              <section className="empty">
                <h2>Start with a payroll plan</h2>
                <button className="primary" onClick={() => navigate("Plan lock")}>
                  Plan a lock
                </button>
              </section>
            )}
            {mode === "fork" && opened && !run?.actions.unlock && !pending && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  void post("propose", { action: "unlock" });
                }}
              >
                Propose unlock
              </button>
            )}
            {mode === "fork" && opened && !run?.actions.unlock && team && (
              <details className="trade-authority spaced">
                <summary>Trading authority</summary>
                <p>
                  Current signer:{" "}
                  {current?.result.positionAuthority && current.result.positionAuthority !== team.vault
                    ? short(current.result.positionAuthority)
                    : "Squads vault"}
                  .
                </p>
                <p>
                  A delegated signer can place and cancel orders. Trades can lose money. The proposal keeps
                  withdrawals and SOL collateral swaps under the vault.
                </p>
                <div className="delegate-controls">
                  <label>
                    Position authority{" "}
                    <select value={delegate} onChange={(event) => setDelegate(Number(event.target.value))}>
                      <option value={-1}>Squads vault</option>
                      {team.members.map((key, index) => (
                        <option key={key} value={index}>
                          Member {index + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={busy || Boolean(pending)}
                    onClick={() => {
                      void post("propose", { action: "delegate", member: delegate });
                    }}
                  >
                    Propose signer change
                  </button>
                </div>
              </details>
            )}
            {mode === "fork" &&
              run?.actions.unlock &&
              !run.actions.releaseBuffer &&
              Number(run.actions.unlock.result.quoteCollateral) > 0 &&
              !pending && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    void post("propose", { action: "release-buffer" });
                  }}
                >
                  Propose buffer release
                </button>
              )}
          </>
        )}
        {screen === "Connect" && (
          <section className="subpage">
            <p className="eyebrow">SQUADS V4</p>
            <h1>Connect a treasury.</h1>
            <div className="row">
              <div>
                <h2>Demo team (3 of 5)</h2>
                {team && (
                  <p className="mono" title={team.vault}>
                    {short(team.vault)}
                  </p>
                )}
              </div>
              {fork.available ? (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    void post("connect").then((result) => {
                      if (result?.evidence) {
                        setMode("fork");
                        setPreview(undefined);
                        setScreen("Plan lock");
                      }
                    });
                  }}
                >
                  Connect local fork
                </button>
              ) : (
                <button
                  className="primary"
                  onClick={() => {
                    setMode("replay");
                    navigate("Overview");
                  }}
                >
                  Open recorded demo
                </button>
              )}
            </div>
            <form className="inspect" onSubmit={readVault} aria-busy={inspecting}>
              <label>
                Squads multisig address{" "}
                <input name="address" required autoComplete="off" spellCheck={false} />
              </label>
              <button disabled={inspecting}>{inspecting ? "Reading mainnet…" : "Read mainnet vault"}</button>
            </form>
            {inspectionError && <p role="alert">{inspectionError}</p>}
            {inspection && (
              <dl className="detail-grid">
                <div>
                  <dt>Vault</dt>
                  <dd className="mono" title={inspection.vault}>
                    {short(inspection.vault)}
                  </dd>
                </div>
                <div>
                  <dt>Threshold</dt>
                  <dd>
                    {inspection.threshold} of {inspection.members.length}
                  </dd>
                </div>
                <div>
                  <dt>SOL</dt>
                  <dd>{number.format(inspection.sol)}</dd>
                </div>
                <div>
                  <dt>USDC</dt>
                  <dd>{usd(inspection.usdc)}</dd>
                </div>
                <div>
                  <dt>Phoenix trader</dt>
                  <dd className="mono">{inspection.trader ? short(inspection.trader) : "Unregistered"}</dd>
                </div>
                <div>
                  <dt>Members</dt>
                  <dd>
                    {inspection.members.map((key) => (
                      <span className="mono member-key" title={key} key={key}>
                        {short(key)}
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            )}
          </section>
        )}
        {screen === "Plan lock" && (
          <section className="subpage">
            <p className="eyebrow">TREASURY PLANNER</p>
            <h1>Plan a runway lock.</h1>
            <form className="planner" onSubmit={calculate}>
              <label>
                Monthly payroll (USD)
                <input name="burn" type="number" defaultValue="5000" min=".01" step=".01" required />
              </label>
              <label>
                Months
                <input name="months" type="number" defaultValue="12" min="1" max="24" required />
              </label>
              <label>
                SOL collateral ratio
                <input name="ratio" type="number" defaultValue="1" min=".01" step=".01" required />
              </label>
              <label>
                USDC funding buffer
                <input name="buffer" type="number" defaultValue="300" min="0" step=".01" required />
              </label>
              <label>
                Maximum price impact (bps)
                <input name="impact" type="number" defaultValue="10" min="0" max="9999" required />
              </label>
              <button className="primary" disabled={busy}>
                Calculate lock
              </button>
            </form>
            {preview && (
              <section className="plan-result" aria-live="polite">
                {preview.status === "ready" ? (
                  <>
                    <h2>{usd(preview.contractedUsd)} in projected payroll</h2>
                    <dl className="detail-grid">
                      <div>
                        <dt>Short</dt>
                        <dd>{number.format(preview.shortSol)} SOL</dd>
                      </div>
                      <div>
                        <dt>Collateral</dt>
                        <dd>{number.format(preview.collateralSol)} SOL</dd>
                      </div>
                      <div>
                        <dt>Order floor</dt>
                        <dd>{usd(preview.limitPrice)}</dd>
                      </div>
                      <div>
                        <dt>Expected impact</dt>
                        <dd>{number.format(preview.impactBps)} bps</dd>
                      </div>
                      <div>
                        <dt>Upside threshold</dt>
                        <dd>
                          {preview.upsideThreshold ? usd(preview.upsideThreshold) : "No finite threshold"}
                        </dd>
                      </div>
                      <div>
                        <dt>Funding reserve estimate</dt>
                        <dd>
                          {preview.recommendedBuffer === null
                            ? "Insufficient history"
                            : usd(preview.recommendedBuffer)}
                        </dd>
                      </div>
                      {preview.fundingUsdRange && (
                        <div>
                          <dt>Historical funding range estimate</dt>
                          <dd>{preview.fundingUsdRange.map(usd).join(" to ")}</dd>
                        </div>
                      )}
                      <div>
                        <dt>First payday</dt>
                        <dd>{when(preview.paydays[0].scheduledAt)}</dd>
                      </div>
                    </dl>
                    {mode === "fork" && !opened && !pending && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => {
                          void post("propose", { action: "lock" });
                        }}
                      >
                        Propose lock
                      </button>
                    )}
                  </>
                ) : (
                  <p>{preview.message}</p>
                )}
              </section>
            )}
          </section>
        )}
        {screen === "Paydays" && (
          <section className="subpage">
            <p className="eyebrow">PAYROLL SCHEDULE</p>
            <h1>Paydays.</h1>
            {plan ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">SOL slice</th>
                    <th scope="col">Vault USDC</th>
                    <th scope="col">Net delivery</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.paydays.map((day) => {
                    const result = run?.actions[`payday-${day.number}`];
                    return (
                      <tr key={day.number}>
                        <th scope="row">{when(day.scheduledAt)}</th>
                        <td>{number.format(day.sellSol)}</td>
                        <td>{result?.usdcToVault === undefined ? "Scheduled" : usd(result.usdcToVault)}</td>
                        <td>
                          {result?.netDeliveredUsd === undefined ? "Pending" : usd(result.netDeliveredUsd)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p>Plan a lock to see the schedule.</p>
            )}
            {mode === "fork" &&
              opened &&
              !run?.actions.unlock &&
              plan?.paydays.some((day) => !run.actions[`payday-${day.number}`]) &&
              !pending && (
                <button
                  className="primary spaced"
                  disabled={busy}
                  onClick={() => {
                    void post("propose", { action: "payday" });
                  }}
                >
                  Propose next payday
                </button>
              )}
          </section>
        )}
        {screen === "Verify" && (
          <section className="subpage">
            <p className="eyebrow">TRANSACTION EVIDENCE</p>
            <h1>Verify it yourself.</h1>
            <p>
              Every recorded control action uses the mainnet programs on a local fork. Reproduce the run with
              no keys and no funds.
            </p>
            {team && (
              <p className="vault-line">
                <strong>Squads vault</strong>
                <code>{team.vault}</code>
              </p>
            )}
            <div className="receipts">
              {run?.transactions.map((row) => (
                <details key={row.signature}>
                  <summary>
                    <span>{label(row.label)}</span>
                    <span>Slot {row.slot.toLocaleString("en-US")}</span>
                  </summary>
                  <code>{row.signature}</code>
                  {stages
                    .filter(({ receipt }) => receipt.signature === row.signature)
                    .map((action) => (
                      <p className="receipt-effects" key={action.receipt.signature}>
                        {number.format(Number(action.result.baseLots) / 10 ** (market?.baseLotDecimals ?? 2))}{" "}
                        SOL net position · {sol(action.result.nativeSolLamports)} SOL held as collateral
                        {action.usdcToVault === undefined
                          ? ""
                          : ` · ${usd(action.usdcToVault)} credited to vault`}
                      </p>
                    ))}
                  {row.error !== null && <pre>{JSON.stringify(row.error, null, 2)}</pre>}
                  <pre>{row.logs.filter((log) => log.includes("Program log:")).join("\n")}</pre>
                </details>
              ))}
            </div>
          </section>
        )}
      </main>
      <footer className="shell">
        <span>Tidal Runway</span>
        <span>Phoenix · Squads · Solana</span>
      </footer>
    </>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
