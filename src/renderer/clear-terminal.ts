import type { Terminal } from '@xterm/xterm';

interface XtermBuffer {
  lines: { length: number; trimStart(count: number): void; set(index: number, line: unknown): void };
  ybase: number;
  ydisp: number;
  clearAllMarkers(): void;
  getBlankLine(): unknown;
}

export function clearTerminalDisplay(terminal: Terminal) {
  // xterm 5.5 clear() deliberately retains the cursor line. Call its erase handler
  // out of band so clearing cannot be swallowed by a fragmented CSI, OSC or DCS.
  const { _core: core } = terminal as unknown as {
    _core: {
      buffers: { active: XtermBuffer; normal: XtermBuffer };
      _inputHandler: { eraseInDisplay(params: { params: number[] }): void };
    };
  };
  terminal.clearSelection();
  terminal.scrollToBottom();
  core._inputHandler.eraseInDisplay({ params: [2] });
  core._inputHandler.eraseInDisplay({ params: [3] });
  // An alternate screen has no history. Discard its underlying normal screen too.
  const { active, normal } = core.buffers;
  if (active !== normal) {
    normal.clearAllMarkers();
    normal.lines.trimStart(normal.ybase);
    normal.ybase = normal.ydisp = 0;
    for (let row = 0; row < normal.lines.length; row++) normal.lines.set(row, normal.getBlankLine());
  }
  terminal.refresh(0, terminal.rows - 1);
}
