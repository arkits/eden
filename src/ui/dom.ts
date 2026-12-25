type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown>;

/** Small hyperscript helper. Text is always escaped because it goes through text nodes. */
export function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Props | null = null,
	...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props ?? {})) {
		if (v === undefined || v === false || v === null) continue;
		if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
		else if (k === "style" && typeof v === "object") {
			for (const [p, x] of Object.entries(v as Record<string, string>)) el.style.setProperty(p, x);
		} else el.setAttribute(k, v === true ? "" : String(v));
	}
	for (const c of children.flat())
		if (c !== false && c !== null && c !== undefined) el.append(c instanceof Node ? c : String(c));
	return el;
}
