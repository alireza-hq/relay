import type { IBuffer, IDecoration, IMarker, Terminal } from '@xterm/xterm';
import { compileHighlightProfile, matchHighlightLine, maxHighlightText, type HighlightProfile } from '../shared/highlighting';

interface Cell {
  start: number;
  end: number;
  column: number;
  width: number;
  text: string;
  defaultFg: boolean;
  defaultBg: boolean;
  plain: boolean;
  hidden: boolean;
}
interface Row { index: number; cells: Cell[] }
interface Style { foreground?: string; background?: string; bold: boolean }
interface Run extends Style { column: number; width: number; cells: Cell[] }
interface PaintedRow { marker: IMarker; decorations: IDecoration[]; signature: string }

const maxWrappedRows = 24;
const retainedRows = 96;

function readLogicalLine(buffer: IBuffer, first: number, cols: number) {
  const rows: Row[] = [];
  const cell = buffer.getNullCell();
  let text = '';
  let index = first;
  do {
    const line = buffer.getLine(index);
    if (!line) break;
    const next = buffer.getLine(index + 1);
    const continued = next?.isWrapped;
    const cells: Cell[] = [];
    for (let column = 0; column < cols && text.length < maxHighlightText; column++) {
      const current = line.getCell(column, cell);
      if (!current) break;
      const width = current.getWidth();
      if (!width) continue;
      const chars = current.getChars();
      if (!chars && column === cols - 1 && continued && next.getCell(0)?.getWidth() === 2) continue;
      const value = chars || ' ';
      const start = text.length;
      text += value;
      cells.push({
        start, end: text.length, column, width, text: value,
        defaultFg: current.isFgDefault() && !current.isInverse() && !current.isInvisible(),
        defaultBg: current.isBgDefault() && !current.isInverse() && !current.isInvisible(),
        plain: !current.isBold() && !current.isItalic() && !current.isDim() && !current.isInverse() && !current.isInvisible(),
        hidden: Boolean(current.isInvisible()),
      });
    }
    rows.push({ index, cells });
    index++;
    if (!continued) break;
  } while (rows.length < maxWrappedRows && text.length < maxHighlightText);
  return { text: text.trimEnd(), rows, next: index };
}

function rowRuns(row: Row, matches: ReturnType<typeof matchHighlightLine>, preserveAnsi: boolean) {
  const runs: Run[] = [];
  let matchIndex = 0;
  for (const cell of row.cells) {
    while (matches[matchIndex] && matches[matchIndex]!.end <= cell.start) matchIndex++;
    const match = matches[matchIndex];
    if (!match || match.start >= cell.end || cell.hidden) continue;
    const rule = match.rule;
    const foreground = !preserveAnsi || cell.defaultFg ? rule.foreground : undefined;
    const background = !preserveAnsi || cell.defaultBg ? rule.background : undefined;
    const bold = rule.bold && cell.plain && Boolean(foreground);
    if (!foreground && !background && !bold) continue;
    const last = runs.at(-1);
    if (last && last.column + last.width === cell.column
      && last.foreground === foreground && last.background === background && last.bold === bold) {
      last.width += cell.width;
      if (bold) last.cells.push(cell);
    } else {
      runs.push({ column: cell.column, width: cell.width, cells: bold ? [cell] : [], foreground, background, bold });
    }
  }
  return runs;
}

export class TerminalHighlighter {
  private profile?: HighlightProfile;
  private rules: ReturnType<typeof compileHighlightProfile> = [];
  private visible = false;
  private frame = 0;
  private scan?: { first: number; end: number; next: number; revision: number };
  private revision = 0;
  private rows = new Map<number, PaintedRow>();
  private cache = new Map<string, ReturnType<typeof matchHighlightLine>>();
  private readonly subscriptions;

  constructor(private readonly terminal: Terminal) {
    this.subscriptions = [
      terminal.onWriteParsed(() => { this.revision++; this.schedule(); }),
      terminal.onScroll(() => this.schedule()),
      terminal.onRender(() => {
        if (terminal.buffer.active.viewportY !== this.scan?.first) this.schedule();
      }),
      terminal.onResize(() => { this.clearDecorations(); this.schedule(); }),
      terminal.buffer.onBufferChange(() => { this.scan = undefined; this.schedule(); }),
    ];
  }

  configure(profile: HighlightProfile | undefined, visible: boolean) {
    if (profile !== this.profile) {
      this.profile = profile;
      this.rules = profile ? compileHighlightProfile(profile) : [];
      this.reset();
    }
    this.visible = visible;
    if (!visible) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.scan = undefined;
    }
    this.schedule();
  }

  private schedule() {
    if (!this.visible || !this.rules.length || this.frame || this.terminal.buffer.active.type !== 'normal') return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.paint(); });
  }

  private clearDecorations() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.scan = undefined;
    for (const entry of this.rows.values()) entry.marker.dispose();
    this.rows.clear();
  }

  reset() {
    this.cache.clear();
    this.clearDecorations();
  }

  private paint() {
    const terminal = this.terminal;
    const buffer = terminal.buffer.active;
    const first = buffer.viewportY;
    const end = Math.min(buffer.length, first + terminal.rows);
    // xterm exposes public markers only in the normal scrollback buffer.
    if (!this.visible || !this.profile || buffer.type !== 'normal') return;
    const retained = new Map<number, PaintedRow>();
    for (const entry of this.rows.values()) {
      const line = entry.marker.line;
      if (entry.marker.isDisposed || line < Math.max(0, first - retainedRows) || line >= end + retainedRows || retained.has(line)) {
        entry.marker.dispose();
      } else retained.set(line, entry);
    }
    this.rows = retained;
    if (this.scan?.first !== first || this.scan.end !== end || this.scan.next >= end) {
      this.scan = { first, end, next: first, revision: this.revision };
    }
    const scan = this.scan;

    let begin = scan.next;
    if (begin === first) {
      const lookBehind = Math.min(maxWrappedRows - 1, Math.max(0, Math.floor(maxHighlightText / terminal.cols) - 1));
      for (let count = 0; count < lookBehind && begin > 0 && buffer.getLine(begin)?.isWrapped; count++) begin--;
    }
    const deadline = performance.now() + 6;
    while (begin < end) {
      const line = readLogicalLine(buffer, begin, terminal.cols);
      if (line.next <= begin) break;
      let matches = this.cache.get(line.text);
      if (!matches) {
        matches = matchHighlightLine(line.text, this.rules);
        if (this.cache.size === 128) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(line.text, matches);
      }
      for (const row of line.rows) {
        if (row.index < scan.next || row.index >= end) continue;
        const desired = matches.length ? rowRuns(row, matches, this.profile.preserveAnsi) : [];
        const signature = JSON.stringify(desired);
        const painted = this.rows.get(row.index);
        if (painted?.signature === signature) continue;
        if (painted) {
          painted.marker.dispose();
          this.rows.delete(row.index);
        }
        if (desired.length) {
          const entry = this.decorate(row.index, desired, signature);
          if (entry) this.rows.set(row.index, entry);
        }
      }
      begin = line.next;
      scan.next = begin;
      if (performance.now() >= deadline && begin < end) { this.schedule(); return; }
    }
    if (scan.revision !== this.revision) this.schedule();
  }

  private decorate(row: number, runs: Run[], signature: string) {
    const terminal = this.terminal;
    const buffer = terminal.buffer.active;
    const marker = terminal.registerMarker(row - buffer.baseY - buffer.cursorY);
    if (!marker) return;
    const decorations = runs.flatMap(run => {
      const decoration = terminal.registerDecoration({
        marker, x: run.column, width: run.width, foregroundColor: run.foreground, backgroundColor: run.background, layer: 'bottom',
      });
      if (!decoration) return [];
      decoration.onRender(element => {
        element.classList.add('relay-keyword-decoration');
        if (!run.bold) return;
        element.classList.add('relay-keyword-bold');
        element.setAttribute('aria-hidden', 'true');
        element.style.fontFamily = terminal.options.fontFamily ?? 'monospace';
        element.style.fontSize = terminal.options.fontSize + 'px';
        element.style.fontWeight = String(terminal.options.fontWeight ?? 'normal');
        element.style.setProperty('--keyword-ink', run.foreground ?? terminal.options.theme?.foreground ?? '#ffffff');
        if (element.childElementCount) return;
        for (const cell of run.cells) {
          const glyph = element.ownerDocument.createElement('span');
          glyph.style.left = (cell.column - run.column) * 100 / run.width + '%';
          glyph.textContent = cell.text;
          element.append(glyph);
        }
      });
      return [decoration];
    });
    if (decorations.length) return { marker, decorations, signature };
    marker.dispose();
  }

  dispose() {
    this.reset();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
