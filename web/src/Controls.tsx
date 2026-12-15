/**
 * A variable's control: a slider for a number; for a choice, a segmented control when every option fits on one line
 * (at most SEGMENTS_MAX of them), else a select that opens a menu; for a multi, a row of toggles on the same track when
 * every option fits, else a select whose menu has a checkbox per option and stays open while they are toggled. The parts
 * come from Base UI (https://base-ui.com), unstyled and accessible: Slider, RadioGroup, ToggleGroup and Select. It lives on the canvas as a control card, so it can stand
 * anywhere on the page. A new value reaches bound frames and chart lines at once, in this browser, and the server a
 * moment later, which reruns the cards that depend on it.
 */
import { useId, useRef } from "react";
import { useValue } from "@tldraw/state-react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Select } from "@base-ui/react/select";
import { Slider } from "@base-ui/react/slider";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Check, ChevronsUpDown } from "lucide-react";
import { READ_ONLY, saveVariable, setValue, values, type Value, type Variable } from "./model";

const SEND_EVERY_MS = 120;
const SEGMENTS_MAX = 5;
const SEGMENT_PADDING = 22;
const NAME_GAP = 12;

let measurer: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 7;
  measurer.font = font;
  return measurer.measureText(text).width;
}

/** Whether a choice's options all fit side by side in a card this wide, beside the variable's name. */
export function fitsSegments(options: string[], name: string, width: number, most = SEGMENTS_MAX): boolean {
  if (options.length > most) return false;
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans") || "sans-serif";
  let needed = textWidth(name, `500 12px ${family}`) + NAME_GAP + 4;
  for (const option of options) needed += textWidth(option, `500 12px ${family}`) + SEGMENT_PADDING;
  return needed <= width;
}

const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

export function Control({ page, name, variable, width }: { page: string; name: string; variable: Variable; width: number }) {
  const value = useValue("value", () => values.get()[page]?.[name] ?? variable.value, [page, name]);
  const nameId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<Value>(value);
  const change = (next: Value) => {
    setValue(page, name, next);
    latest.current = next;
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void saveVariable(page, name, latest.current);
    }, SEND_EVERY_MS);
  };
  const label = (
    <span className="control-name" id={nameId}>
      {name}
    </span>
  );
  if (variable.type === "number") {
    const longest = Math.max(String(variable.min).length, String(variable.max).length, String(variable.step).length + 1);
    return (
      <div className="control">
        {label}
        <Slider.Root className="control-slider nodrag nowheel" data-control="" value={Number(value)} min={variable.min} max={variable.max} step={variable.step} disabled={READ_ONLY} onValueChange={(next) => change(next as number)} onPointerDown={stop}>
          <Slider.Control className="control-slider-hit">
            <Slider.Track className="control-slider-track">
              <Slider.Indicator className="control-slider-fill" />
              <Slider.Thumb className="control-slider-thumb" aria-labelledby={nameId} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <output className="control-value" style={{ minWidth: `${longest}ch` }}>
          {value}
        </output>
      </div>
    );
  }
  if (variable.type === "multi") {
    const chosen = Array.isArray(value) ? value : [];
    const choose = (next: string[]) => change(variable.options.filter((option) => next.includes(option)));
    if (fitsSegments(variable.options, name, width, Infinity))
      return (
        <div className="control">
          {label}
          <ToggleGroup multiple className="control-segments nodrag nowheel" data-control="" aria-labelledby={nameId} value={chosen} disabled={READ_ONLY} onValueChange={choose} onPointerDown={stop}>
            {variable.options.map((option) => (
              <Toggle key={option} value={option} className="control-segment">
                {option}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
      );
    return (
      <div className="control">
        {label}
        <Select.Root multiple value={chosen} disabled={READ_ONLY} onValueChange={choose}>
          <Select.Trigger className="control-select nodrag nowheel" data-control="" aria-labelledby={nameId} onPointerDown={stop}>
            <Select.Value className="control-select-value">{(picked: string[]) => (picked.length ? picked.join(", ") : <span className="control-select-none">none</span>)}</Select.Value>
            <Select.Icon className="control-select-icon">
              <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden="true" />
            </Select.Icon>
          </Select.Trigger>
          <Select.Portal>
            <Select.Positioner className="control-menu-positioner" sideOffset={4} alignItemWithTrigger={false}>
              <Select.Popup className="control-menu" data-control="">
                <Select.List className="control-menu-list">
                  {variable.options.map((option) => (
                    <Select.Item key={option} value={option} className="control-menu-item control-menu-toggle">
                      <span className="control-menu-box" aria-hidden="true">
                        <Select.ItemIndicator className="control-menu-tick">
                          <Check size={11} strokeWidth={2.5} />
                        </Select.ItemIndicator>
                      </span>
                      <Select.ItemText>{option}</Select.ItemText>
                    </Select.Item>
                  ))}
                </Select.List>
              </Select.Popup>
            </Select.Positioner>
          </Select.Portal>
        </Select.Root>
      </div>
    );
  }
  const current = String(value);
  if (fitsSegments(variable.options, name, width))
    return (
      <div className="control">
        {label}
        <RadioGroup className="control-segments nodrag nowheel" data-control="" aria-labelledby={nameId} value={current} disabled={READ_ONLY} onValueChange={(next) => change(String(next))} onPointerDown={stop}>
          {variable.options.map((option) => (
            <Radio.Root key={option} value={option} className="control-segment">
              {option}
            </Radio.Root>
          ))}
        </RadioGroup>
      </div>
    );
  return (
    <div className="control">
      {label}
      <Select.Root value={current} disabled={READ_ONLY} onValueChange={(next) => next !== null && change(String(next))}>
        <Select.Trigger className="control-select nodrag nowheel" data-control="" aria-labelledby={nameId} onPointerDown={stop}>
          <Select.Value className="control-select-value" />
          <Select.Icon className="control-select-icon">
            <ChevronsUpDown size={14} strokeWidth={1.75} aria-hidden="true" />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="control-menu-positioner" sideOffset={4} alignItemWithTrigger={false}>
            <Select.Popup className="control-menu" data-control="">
              <Select.List className="control-menu-list">
                {variable.options.map((option) => (
                  <Select.Item key={option} value={option} className="control-menu-item">
                    <Select.ItemText>{option}</Select.ItemText>
                    <Select.ItemIndicator className="control-menu-check">
                      <Check size={14} strokeWidth={2} aria-hidden="true" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
