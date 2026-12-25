import { Facet } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";

export interface Pictures {
  /** The picture's address on this device, or null. */
  url: (name: string) => Promise<string | null>;
  has: (name: string) => boolean;
  open: (name: string) => void;
}
const none: Pictures = { url: async () => null, has: () => false, open: () => {} };
export const pictures = Facet.define<Pictures, Pictures>({ combine: (v) => v[0] ?? none });

/** Shows ![[picture.png]] as the picture while its line isn't being edited. */
export class PictureWidget extends WidgetType {
  constructor(readonly name: string, readonly there: boolean) {
    super();
  }
  override eq(o: PictureWidget) {
    return o.name === this.name && o.there === this.there;
  }
  override toDOM(view: EditorView) {
    const p = view.state.facet(pictures);
    const box = document.createElement("span");
    if (!this.there || /\.pdf$/i.test(this.name)) {
      box.className = this.there ? "cm-file" : "cm-missing";
      box.textContent = this.there ? this.name : `${this.name} isn't on this device`;
      if (this.there) box.onclick = () => p.open(this.name);
      return box;
    }
    box.className = "cm-picture";
    const img = box.appendChild(document.createElement("img"));
    img.alt = this.name;
    img.onload = () => view.requestMeasure();
    img.onclick = () => p.open(this.name);
    void p.url(this.name).then((u) => u && (img.src = u));
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}
