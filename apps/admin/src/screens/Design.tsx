import { useState } from "react";
import { Button, Chip, Dialog, Field, Message, PageThumb, Panel, Panels, StatusLine, Table, TableRow, Toggle, Toolbar, RegMark } from "@epaper/theme/forme";

/** Owners only (#/design): every Forme component, live. Rules in docs/DESIGN.md. */
export function Design() {
  const [view, setView] = useState<"a" | "b">("a");
  const [sel, setSel] = useState(1);
  const [ask, setAsk] = useState(false);
  const part = (name: string, children: React.ReactNode) => <section data-testid={`design-${name}`} style={{ margin: "0 0 24px" }}><h3>{name}</h3>{children}</section>;
  return (
    <div className="fm-design">
      <h2>Forme components</h2>
      {part("button", <p><Button variant="primary">Run edition</Button> <Button>Open e-paper</Button> <Button variant="danger">Roll back</Button> <Button disabled>Disabled</Button></p>)}
      {part("toggle", <Toggle label="View" value={view} options={[["a", "Flatplan"], ["b", "List"]]} onChange={setView} />)}
      {part("chip", <p><Chip tone="plain">Draft</Chip> <Chip>Approved</Chip> <Chip tone="review">In review</Chip> <Chip tone="error">Overset</Chip> <Chip tone="selected">Selected</Chip></p>)}
      {part("table row", <Table label="Example" head={["Page", "Section", "Status"]}><TableRow cells={["1", "Front", <Chip key="c">Approved</Chip>]} /><TableRow selected cells={["2", "News", <Chip key="c" tone="review">In review</Chip>]} /></Table>)}
      {part("panel", <Panels><Panel title="Stories on this page">Rules, not cards.</Panel><Panel title="Print check">Failures in magenta.</Panel><Panel title="Story tray">Nothing waiting.</Panel></Panels>)}
      {part("toolbar", <Toolbar label="Example toolbar"><Button aria-label="Previous day">‹</Button><Button aria-label="Next day">›</Button><span className="fm-date">Thursday, 3 December 2026</span><span className="fm-grow" /><Button variant="primary">Run edition</Button></Toolbar>)}
      {part("top bar", <div className="fm-top"><span className="fm-brand"><RegMark />Forme</span><ul className="fm-nav"><li><a href="#/design" aria-current="page">Editions</a></li><li><a href="#/design">Sources</a></li></ul></div>)}
      {part("status line", <StatusLine items={["6 pages", "21 stories placed", "3 in tray", "0 overset", "0 print checks failing"]} />)}
      {part("page thumbnail", <div className="fm-flat">{[1, 2].map((n) => <PageThumb key={n} no={n} section={n === 1 ? "Front" : "News"} fill="92% full" selected={sel === n} onSelect={() => setSel(n)} tag={n === 2 ? "Overset +6%" : null} chip={n === 1 ? <Chip>Approved</Chip> : <Chip tone="error">Overset</Chip>} sketch={<span />} />)}</div>)}
      {part("form field", <Field label="Date of the edition"><input className="fm-input" type="date" /></Field>)}
      {part("dialog", <><Button onClick={() => setAsk(true)}>Open the dialog</Button>{ask && <Dialog label="Please confirm" text="Publish to readers now?"><Button variant="primary" onClick={() => setAsk(false)}>Publish now</Button><Button onClick={() => setAsk(false)}>Cancel</Button></Dialog>}</>)}
      {part("message", <><Message>Saved.</Message><Message tone="warn">This page is in review.</Message><Message tone="error">The print check failed.</Message></>)}
    </div>
  );
}
