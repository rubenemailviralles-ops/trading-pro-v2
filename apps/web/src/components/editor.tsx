"use client";
import { autocompletion, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, bracketMatching, syntaxHighlighting } from "@codemirror/language";
import { linter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { FUNCTIONS, SESSIONS, SOURCES, ZONES, compile } from "@tp/core";
import { useEffect, useRef } from "react";

const KEYWORDS = new Set("strategy long short exit stop target trail breakeven close session days between max risk when and or not crosses above below on at after bars bar trades trade per day end take add avoid news minutes before".split(" "));
const RULES = ["long when ", "short when ", "exit long when ", "exit short when ", "stop ", "stop long at ", "stop short at ", "target ", "trail ", "breakeven at 1R", "take 50% at 1R", "add 50% at 1R", "avoid news 30 minutes", "close before news", "exit after 20 bars", "close at session end", "session london, newyork", "between 09:30 and 16:00 newyork", "days mon, tue, wed, thu", "max 3 trades per day", "risk 1%"];

const language = StreamLanguage.define({
  token(s) {
    if (s.match(/#.*/)) return "comment";
    if (s.match(/"[^"]*"?/)) return "string";
    if (s.match(/\d+:\d\d|\d+[mhdw]\b|\d*\.?\d+\s*(%|R\b)?/)) return "number";
    const w = s.match(/[A-Za-z_]\w*/) as RegExpMatchArray | null;
    if (w) {
      const x = w[0];
      // "close" is both a rule word and the price; the price reading is far more common.
      if (Object.hasOwn(SOURCES, x)) return "atom";
      if (Object.hasOwn(FUNCTIONS, x)) return "propertyName";
      if ((ZONES as readonly string[]).includes(x) || (SESSIONS as readonly string[]).includes(x)) return "atom";
      return KEYWORDS.has(x) ? "keyword" : "variableName";
    }
    s.next(); return null;
  },
});
const highlight = HighlightStyle.define([
  { tag: t.keyword, color: "#e8ecf1", fontWeight: "700" }, { tag: t.propertyName, color: "#8fbcff" }, { tag: t.atom, color: "#c3a6ee" },
  { tag: t.number, color: "#e0b577" }, { tag: t.string, color: "#a9b3c1" }, { tag: t.comment, color: "#7a8799", fontStyle: "italic" }, { tag: t.variableName, color: "#cfd7e1" },
]);
const theme = EditorView.theme({
  "&": { color: "#cfd7e1" }, ".cm-content": { caretColor: "#6ba5f7", padding: "10px 0" }, ".cm-cursor": { borderLeftColor: "#6ba5f7" },
  ".cm-gutters": { background: "transparent", border: "none", color: "#5c697b" }, ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { background: "#2c4468 !important" },
  ".cm-tooltip": { background: "#1f2630", border: "1px solid #3a4453", borderRadius: "5px", color: "#e8ecf1" }, ".cm-tooltip-autocomplete ul li": { padding: "3px 8px" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { background: "#2c4468", color: "#fff" }, ".cm-completionDetail": { color: "#a9b3c1", fontStyle: "normal", marginLeft: "12px" },
  ".cm-diagnostic-error": { borderLeft: "3px solid #f1686b" }, ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy #f1686b 1px", textUnderlineOffset: "4px" }, ".cm-matchingBracket": { background: "#2f3a49 !important" },
}, { dark: true });

function complete(c: CompletionContext) {
  const w = c.matchBefore(/[\w ]*/);
  if (!w) return null;
  const line = c.state.doc.lineAt(c.pos), start = /^\s*[a-z ]*$/i.test(line.text.slice(0, c.pos - line.from)), word = c.matchBefore(/\w+/);
  if (!word && !c.explicit) return null;
  const names = [...c.state.doc.toString().matchAll(/^\s*([A-Za-z_]\w*)\s*=/gm)].map((m) => ({ label: m[1], type: "variable", detail: "defined here" }));
  return {
    from: word?.from ?? c.pos,
    options: [
      ...(start ? RULES.map((label) => ({ label, type: "keyword", boost: 5 })) : []), ...names,
      ...Object.entries(FUNCTIONS).map(([label, d]) => ({ label, type: "function", detail: d.doc, apply: d.args.length ? `${label}(` : `${label}()` })),
      ...Object.entries(SOURCES).map(([label, d]) => ({ label, type: "constant", detail: d.doc })),
      { label: "crosses above", type: "keyword" }, { label: "crosses below", type: "keyword" },
    ],
  };
}

export function ScriptEditor({ value, onChange, readOnly }: { value: string; onChange?: (v: string) => void; readOnly?: boolean }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null), change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(), history(), bracketMatching(), language, syntaxHighlighting(highlight), theme, EditorView.lineWrapping, placeholder("Rules appear here"),
          EditorView.contentAttributes.of({ "aria-label": "Strategy rules" }), EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly),
          autocompletion({ override: [complete], icons: false }), keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          linter((x) => {
            const r = compile(x.state.doc.toString());
            if (r.ok) return [];
            return r.errors.map((e) => { const l = x.state.doc.line(Math.min(e.line, x.state.doc.lines)); const from = Math.min(l.to, l.from + e.col - 1); return { from, to: Math.min(l.to, Math.max(from + 1, l.from + e.endCol - 1)), severity: "error" as const, message: e.message }; });
          }, { delay: 300 }),
          EditorView.updateListener.of((u) => { if (u.docChanged) change.current?.(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // The editor owns its text after mounting; outside changes arrive through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const v = view.current; if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } }); }, [value]);
  return <div ref={host} className="h-full min-h-0 overflow-auto" />;
}
