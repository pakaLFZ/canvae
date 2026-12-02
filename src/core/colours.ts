/**
 * CSS colours as a board may store them (a section's fill and border): a hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa), a colour function with plain arguments (rgb, rgba, hsl, hsla, hwb, lab, lch, oklab, oklch, color), or a named colour (CSS Color Module Level 4, https://www.w3.org/TR/css-color-4/#named-colors). Checked on the server, which has no CSS parser, so the browser never meets a value it would drop.
 */
const NAMED_COLOURS = new Set("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent".split(" "));

const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[-+.%\/,\sa-z0-9]+\)$/i;

export function isCssColour(value: string): boolean {
  const colour = value.trim();
  return HEX_COLOUR.test(colour) || COLOUR_FUNCTION.test(colour) || NAMED_COLOURS.has(colour.toLowerCase());
}

/** What a section's look may say, for the refusals: the keywords, then the colour forms. */
export const SECTION_FILL_FORMS = "none (no fill: what is behind shows through), tint (the faint tint of a top-level section) or a CSS colour such as #fff8e1, rgb(0 0 0 / 0.05) or white";
export const SECTION_BORDER_FORMS = "none (no line), line (the thin grey hairline) or a CSS colour such as #000, rgb(80 80 80) or black";
