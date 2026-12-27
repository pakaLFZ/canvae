/** The card under a page point, as a comment region: its whole box, and its id. */
import { CARD, type CardShape } from "./CardShape";
import type { Editor } from "./editor";

export function cardAt(editor: Editor, point: { x: number; y: number }): { box: [number, number, number, number]; card: string } | null {
  const shape = editor.getShapeAtPoint(point);
  if (!shape || shape.type !== CARD) return null;
  const card = shape as CardShape;
  return { box: [Math.round(card.x), Math.round(card.y), Math.round(card.props.w), Math.round(card.props.h)], card: card.props.card };
}
