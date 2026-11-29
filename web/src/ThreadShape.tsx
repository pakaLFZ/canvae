/**
 * A thread's header: the title above its column, drawn where the server's layout puts it. Dragging it reorders the
 * threads (threads.ts); it takes no edits of its own, and CLI `tabula thread set` changes its title.
 */
import { MathText } from "./Markdown";
import type { ThreadShape } from "./editor";

export { THREAD, type ThreadShape } from "./editor";

export function ThreadView({ shape }: { shape: ThreadShape }) {
  return (
    <div className="shape thread-header" style={{ width: shape.props.w, height: shape.props.h }}>
      <MathText className="thread-title" text={shape.props.title || shape.props.thread} />
    </div>
  );
}
