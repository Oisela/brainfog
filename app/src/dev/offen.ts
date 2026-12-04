import "./offen.css";

/**
 * Marks a control that does not yet do what it should (UI dev mode): spread it onto the element,
 * `<button {...nochOffen}>`. Outside the dev server it is nothing. Take it away with the feature.
 */
export const nochOffen: { "data-dev-offen"?: "" } = import.meta.env.DEV ? { "data-dev-offen": "" } : {};
