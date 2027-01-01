import { useCallback, useEffect, useState } from "react";
import { importDecoration } from "../utils/preloadRecovery.js";
import { useMotionAllowed } from "./motion/useMotionAllowed.js";

// The workspace card in the Home hero: a pad bound with wire along its top edge. Picking a
// tab updates the one real page at once; copies of the pages in between then turn over it
// (up over the wire for a later tab, back down for an earlier one) and are removed.
// The turning pages (PadPages.jsx) load after the page is up; until then, and under reduced
// motion, the content just changes. Styles: "Spiral pad" in pages/Home.css.

const COILS = Array.from({ length: 15 }, (_, i) => i);
const PLACES = ["first", "second", "third"];
const canAnimate = () => typeof Element.prototype.animate === "function";

/** Everything printed on a page. Without `onSelect` it is a picture of one. */
function Page({ workflows, index, onSelect }) {
  const workflow = workflows[index];
  return (
    <div className="studio-window">
      <div className="studio-window-bar">
        <span className="studio-dots" aria-hidden="true">
          ● ● ●
        </span>
        <span>Your business workspace</span>
        <span aria-hidden="true">↗</span>
      </div>
      <div className="studio-workspace">
        <div className="studio-workspace-header">
          <div className="studio-monogram">W</div>
          <div>
            <strong>Good work starts here.</strong>
            <small>A little more connected. A lot more clear.</small>
          </div>
        </div>
        <fieldset className="studio-workflow-tabs" aria-label="Workflow examples">
          {workflows.map((item, i) => (
            <button
              type="button"
              key={item.name}
              aria-pressed={index === i}
              tabIndex={onSelect ? undefined : -1}
              onClick={onSelect ? () => onSelect(i) : undefined}
            >
              {item.name}
            </button>
          ))}
        </fieldset>
        <div className="studio-workflow-content">
          <p className="studio-mini-label">{workflow.eyebrow}</p>
          <h2 aria-live={onSelect ? "polite" : undefined}>
            <span className="studio-line">{workflow.title}</span>
          </h2>
          <div>
            <p>{workflow.description}</p>
            {/* Keyed by place: the row of steps keeps its rhythm when the text changes. */}
            <div className="studio-flow">
              {workflow.steps.map((step, i) => (
                <div key={PLACES[i]}>
                  <span>{i + 1}</span>
                  <small>{step}</small>
                </div>
              ))}
            </div>
            <div className="studio-task-list">
              {workflow.rows.map(([name, status], i) => (
                <div key={name}>
                  <span className="studio-task-icon" aria-hidden="true">
                    {i === 2 ? "✓" : "↗"}
                  </span>
                  <span>{name}</span>
                  <small>{status}</small>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="studio-window-footer">
          <span className="studio-status" /> Built around your workflow{" "}
          <span aria-hidden="true">✦</span>
        </div>
      </div>
    </div>
  );
}

export default function WorkspacePad({ workflows, active, onSelect }) {
  const allowed = useMotionAllowed();
  const [Pages, setPages] = useState(null);
  const [turn, setTurn] = useState(null);
  const settle = useCallback(() => setTurn(null), []);

  useEffect(() => {
    if (!allowed || !canAnimate()) return undefined;
    let mounted = true;
    importDecoration(() => import("./PadPages.jsx"))
      .then((mod) => mounted && setPages(() => mod.default))
      .catch(() => {}); // Without it the tabs still work, just without the turn.
    return () => {
      mounted = false;
    };
  }, [allowed]);

  const select = (index) => {
    if (index === active) return;
    onSelect(index);
    // A new key drops the pages still turning and starts again from the last chosen tab.
    if (allowed && Pages) {
      setTurn((last) => ({ key: (last?.key ?? 0) + 1, from: active, to: index }));
    }
  };

  const turning = Boolean(turn && allowed && Pages);
  return (
    <div className="studio-pad">
      <div className={turning ? "pad-scene is-turning" : "pad-scene"}>
        <Page workflows={workflows} index={active} onSelect={select} />
        {turning ? (
          <Pages
            key={turn.key}
            from={turn.from}
            to={turn.to}
            renderPage={(index) => <Page workflows={workflows} index={index} />}
            onDone={settle}
          />
        ) : null}
      </div>
      <div className="pad-coils" aria-hidden="true">
        {COILS.map((coil) => (
          <span key={coil} />
        ))}
      </div>
    </div>
  );
}
