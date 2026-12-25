// File : src/auth/AJAuthHero.tsx
// Marketing / product panel shown to the left of the AJ login + register card.
// Presentation only: no auth logic lives here.
import logoImg from "../visuals/AJ_Institutional_AlgoHomes_Logo_Dark_706x91.png";
import fyersLogo from "../visuals/fyers.png";
import indLogo from "../visuals/ind.png";
import aliceblueLogo from "../visuals/aliceblue.png";
import zerodhaLogo from "../visuals/kite.png";
import dhanLogo from "../visuals/dhan.png";

const BROKER_CHIPS: { name: string; logo: string }[] = [
  { name: "Fyers", logo: fyersLogo },
  { name: "Indstocks", logo: indLogo },
  { name: "Aliceblue", logo: aliceblueLogo },
  { name: "Zerodha", logo: zerodhaLogo },
  { name: "Dhan", logo: dhanLogo }
];

const STEPS = [
  { n: 1, title: "Connect", text: "Link your brokers once. Fyers, Indstocks, Aliceblue, Zerodha, dhan and Dhan sit side by side in one workspace." },
  { n: 2, title: "Build & test", text: "Shape a strategy, run it through the Backtest Lab, then paper trade it on live market data." },
  { n: 3, title: "Trade live", text: "Go live with risk checks in place and watch every position, order and signal from one screen." }
];

const FEATURES = [
  { icon: "\u25A6", title: "Multi-broker control", text: "One login, every account. Manage positions, orders and sessions across brokers together." },
  { icon: "\u25C8", title: "AJ institutional indicators", text: "AJ Indicator and AJ Spot Sniper, plus VWAP, SuperTrend, FVG, BOS/CHoCH, liquidity sweep and order-flow tools." },
  { icon: "\u2726", title: "Strategy builder + AI assistant", text: "Design rule-based strategies with entries, exits and risk, with an assistant to help you refine them." },
  { icon: "\u21BB", title: "Backtest and paper first", text: "Validate an idea on history and in paper simulation before a single live order goes out." },
  { icon: "\u25B2", title: "Live charts & signals", text: "Real-time charts, signals and an algo monitor so you always know what each strategy is doing." },
  { icon: "\u25CE", title: "Secure multi-workspace", text: "Separate workspaces per user and account, admin-approved access, and an AJ password apart from broker credentials." }
];

// Illustrative candles only (y grows downward, so a lower y is a higher price).
const CLOSES = [70, 66, 69, 60, 63, 55, 58, 50, 54, 47, 51, 44, 48, 40, 45, 38, 42, 34, 38, 30];
const CANDLES = CLOSES.map((c, i) => {
  const o = i === 0 ? 72 : CLOSES[i - 1];
  return {
    x: 14 + i * 17,
    o,
    c,
    h: Math.min(o, c) - 4 - (i % 3) * 2,
    l: Math.max(o, c) + 4 + ((i + 1) % 3) * 2,
    up: c < o
  };
});

export default function AJAuthHero() {
  return (
    <aside className="aj-hero" aria-label="About AJ Institutional AlgoHomes">
      <div className="aj-hero-inner">
        <img src={logoImg} alt="AJ Institutional AlgoHomes" className="aj-hero-logo" />

        <span className="aj-hero-badge">Multi-broker algo trading control center</span>

        <h2 className="aj-hero-title">
          Every broker. Every algo.<br />
          <span className="aj-hero-grad">One trading control center.</span>
        </h2>

        <p className="aj-hero-lead">
          AJ Institutional AlgoHomes brings your broker accounts, institutional-grade AJ indicators,
          strategy builder, paper simulation and live execution into a single secure workspace, so you
          can stop juggling platforms and start running a process.
        </p>

        <div className="aj-hero-brokers">
          <span className="aj-hero-brokers-label">Works with</span>
          {BROKER_CHIPS.map(b => (
            <span key={b.name} className="aj-hero-chip">
              <span className="aj-hero-chip-badge" aria-hidden="true">
                <img src={b.logo} alt="" className="aj-hero-chip-logo" />
              </span>
              {b.name}
            </span>
          ))}
        </div>

        <ol className="aj-hero-steps">
          {STEPS.map(s => (
            <li key={s.n}>
              <span className="aj-hero-step-n">{s.n}</span>
              <div>
                <strong>{s.title}</strong>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="aj-hero-preview" aria-hidden="true">
          <div className="aj-hero-preview-top">
            <div>
              <strong>AJ Spot Sniper</strong>
              <small>NIFTY 50 &middot; 5 min &middot; Illustrative preview</small>
            </div>
            <span className="aj-hero-live">paper</span>
          </div>
          <svg viewBox="0 0 360 100" className="aj-hero-chart" preserveAspectRatio="none">
            <line x1="8" y1="76" x2="352" y2="30" stroke="#f59e0b" strokeWidth="1" strokeDasharray="4 4" opacity="0.55" />
            {CANDLES.map((k, i) => (
              <g key={i} stroke={k.up ? "#22c55e" : "#ef4444"} fill={k.up ? "#22c55e" : "#ef4444"}>
                <line x1={k.x} y1={k.h} x2={k.x} y2={k.l} strokeWidth="1.2" />
                <rect x={k.x - 4} y={Math.min(k.o, k.c)} width="8" height={Math.max(3, Math.abs(k.o - k.c))} rx="1" />
              </g>
            ))}
          </svg>
          <div className="aj-hero-preview-stats">
            <div><span>Mode</span><b className="aj-hero-tag">PAPER</b></div>
            <div><span>Risk check</span><b className="aj-hero-ok">Passed</b></div>
            <div><span>Execution</span><b>Multi-broker</b></div>
          </div>
        </div>

        <div className="aj-hero-grid">
          {FEATURES.map(f => (
            <div key={f.title} className="aj-hero-card">
              <span className="aj-hero-card-icon">{f.icon}</span>
              <div>
                <strong>{f.title}</strong>
                <p>{f.text}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="aj-hero-risk">
          Trading in securities and derivatives involves risk. Past performance does not guarantee future results.
        </p>
      </div>

      <style>{`
        .aj-hero { position: relative; overflow: hidden; color: #e6edf9; background:
          radial-gradient(900px 500px at 12% -8%, rgba(37,99,235,0.28), transparent 60%),
          radial-gradient(700px 420px at 95% 105%, rgba(16,185,129,0.12), transparent 60%),
          linear-gradient(160deg, #0a1226 0%, #080e1d 100%); }
        .aj-hero::before { content: ""; position: absolute; inset: 0; pointer-events: none; opacity: 0.5;
          background-image: linear-gradient(rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.06) 1px, transparent 1px);
          background-size: 44px 44px; -webkit-mask-image: linear-gradient(180deg, #000 0%, transparent 85%); mask-image: linear-gradient(180deg, #000 0%, transparent 85%); }
        .aj-hero-inner { position: relative; max-width: 780px; margin: 0 auto; padding: 44px 48px 36px; }
        .aj-hero-logo { height: 46px; width: auto; max-width: 100%; object-fit: contain; display: block; margin-bottom: 26px; }
        .aj-hero-badge { display: inline-block; padding: 6px 14px; border-radius: 999px; font-size: 12px; font-weight: 600; letter-spacing: 0.3px; color: #93c5fd; background: rgba(37,99,235,0.12); border: 1px solid rgba(96,165,250,0.35); }
        .aj-hero-title { margin: 18px 0 14px; font-size: clamp(30px, 3.4vw, 48px); line-height: 1.1; font-weight: 800; letter-spacing: -0.8px; color: #f8fafc; }
        .aj-hero-grad { background: linear-gradient(90deg, #60a5fa, #34d399); -webkit-background-clip: text; background-clip: text; color: transparent; }
        .aj-hero-lead { margin: 0 0 20px; max-width: 640px; font-size: 15px; line-height: 1.65; color: #a9b8d0; }

        .aj-hero-brokers { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 26px; }
        .aj-hero-brokers-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #6b7c99; margin-right: 4px; }
        .aj-hero-chip { display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px 5px 6px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #dbe5f5; background: rgba(15,23,42,0.7); border: 1px solid #263552; }
        .aj-hero-chip-badge { width: 27px; height: 27px; flex: 0 0 27px; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; border-radius: 50%; background: #0b1020; border: 1px solid #31415f; box-sizing: border-box; }
        .aj-hero-chip-logo { display: block; width: 23px; height: 23px; object-fit: contain; object-position: center; border-radius: 50%; }
        :is(html[data-theme="light"], body[data-theme="light"], html.light, body.light, .theme-light) .aj-hero-chip-badge { background: #ffffff; border-color: #cbd5e1; }
        .aj-hero-chip-dot { width: 20px; height: 20px; border-radius: 50%; background: linear-gradient(135deg, #3b82f6, #1d4ed8); }

        .aj-hero-steps { list-style: none; margin: 0 0 26px; padding: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
        .aj-hero-steps li { display: flex; gap: 11px; align-items: flex-start; }
        .aj-hero-step-n { flex: 0 0 auto; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff; background: #3b82f6; }
        .aj-hero-steps strong { display: block; font-size: 14px; color: #f1f5f9; margin-bottom: 3px; }
        .aj-hero-steps p { margin: 0; font-size: 12px; line-height: 1.5; color: #8fa1bd; }

        .aj-hero-preview { margin-bottom: 24px; padding: 16px 18px; border-radius: 14px; background: rgba(13,21,39,0.88); border: 1px solid #25334f; box-shadow: 0 18px 40px rgba(0,0,0,0.35); }
        .aj-hero-preview-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
        .aj-hero-preview-top strong { display: block; font-size: 15px; color: #f1f5f9; }
        .aj-hero-preview-top small { font-size: 11px; color: #8fa1bd; }
        .aj-hero-live { padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; color: #4ade80; background: rgba(34,197,94,0.14); border: 1px solid rgba(74,222,128,0.35); }
        .aj-hero-chart { display: block; width: 100%; height: 96px; margin: 12px 0 10px; }
        .aj-hero-preview-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
        .aj-hero-preview-stats span { display: block; font-size: 11px; color: #7f91ae; margin-bottom: 3px; }
        .aj-hero-preview-stats b { font-size: 13px; color: #e2e8f0; }
        .aj-hero-tag { display: inline-block; padding: 2px 8px; border-radius: 5px; font-size: 11px !important; background: #1e3a8a; color: #bfdbfe !important; }
        .aj-hero-ok { color: #4ade80 !important; }

        .aj-hero-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
        .aj-hero-card { display: flex; gap: 12px; align-items: flex-start; padding: 14px 15px; border-radius: 12px; background: rgba(15,23,42,0.6); border: 1px solid #22304b; transition: border-color 0.15s, transform 0.15s; }
        .aj-hero-card:hover { border-color: #3b82f6; transform: translateY(-1px); }
        .aj-hero-card-icon { flex: 0 0 auto; width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; font-size: 15px; color: #93c5fd; background: rgba(37,99,235,0.16); }
        .aj-hero-card strong { display: block; font-size: 13px; color: #f1f5f9; margin-bottom: 3px; }
        .aj-hero-card p { margin: 0; font-size: 12px; line-height: 1.5; color: #8fa1bd; }
        .aj-hero-risk { margin: 22px 0 0; font-size: 11px; color: #5f7090; }

        @media (max-width: 1180px) { .aj-hero-inner { padding: 36px 32px 30px; } .aj-hero-steps { grid-template-columns: 1fr; } }
        @media (max-width: 960px) {
          .aj-hero-inner { padding: 28px 20px 32px; }
          .aj-hero-logo, .aj-hero-preview, .aj-hero-grid, .aj-hero-steps { display: none; }
          .aj-hero-title { font-size: 26px; }
        }
      `}</style>
    </aside>
  );
}