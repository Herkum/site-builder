// What the editor offers for each block type: its form fields and the props
// a freshly added block starts with. How a block *looks* lives in
// render/render.js (and its Python port); a new type needs an entry here,
// a renderer in both, and a case in backend/tests/test_renderer_parity.py.

export const BLOCK_TYPES = {
  hero: {
    label: "Hero",
    description: "Big headline with an optional button and background photo",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "subheading", label: "Subheading", type: "textarea" },
      { name: "buttonText", label: "Button text", type: "text", hint: "Leave empty for no button" },
      { name: "buttonUrl", label: "Button link", type: "url" },
      { name: "image", label: "Background photo", type: "image" },
      { name: "align", label: "Alignment", type: "select", options: [["center", "Centered"], ["left", "Left"]] },
    ],
    defaults: {
      heading: "Welcome to my site",
      subheading: "Say what you do in a sentence or two.",
      buttonText: "Get in touch",
      buttonUrl: "#",
      image: "",
      align: "center",
    },
  },
  text: {
    label: "Text",
    description: "A heading and paragraphs",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "body", label: "Text", type: "textarea", rows: 8, hint: "Leave a blank line between paragraphs" },
    ],
    defaults: { heading: "About", body: "Tell visitors who you are and what you offer." },
  },
  image: {
    label: "Image",
    description: "A single photo with an optional caption",
    fields: [
      { name: "src", label: "Image", type: "image" },
      { name: "alt", label: "Description", type: "text", hint: "Read aloud by screen readers" },
      { name: "caption", label: "Caption", type: "text" },
      { name: "width", label: "Width", type: "select", options: [["narrow", "Narrow"], ["wide", "Wide"], ["full", "Full width"]] },
    ],
    defaults: { src: "", alt: "", caption: "", width: "wide" },
  },
  features: {
    label: "Features",
    description: "A grid of cards: services, highlights, reasons",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "items",
        label: "Cards",
        type: "list",
        itemLabel: "Card",
        fields: [
          { name: "title", label: "Title", type: "text" },
          { name: "text", label: "Text", type: "textarea" },
        ],
        newItem: { title: "New card", text: "" },
      },
    ],
    defaults: {
      heading: "What we offer",
      items: [
        { title: "First thing", text: "A short description." },
        { title: "Second thing", text: "A short description." },
        { title: "Third thing", text: "A short description." },
      ],
    },
  },
  gallery: {
    label: "Gallery",
    description: "A grid of photos",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      {
        name: "images",
        label: "Photos",
        type: "list",
        itemLabel: "Photo",
        fields: [
          { name: "src", label: "Image", type: "image" },
          { name: "alt", label: "Description", type: "text" },
        ],
        newItem: { src: "", alt: "" },
      },
    ],
    defaults: { heading: "Gallery", images: [] },
  },
  cta: {
    label: "Call to action",
    description: "A highlighted band with a button",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "text", label: "Text", type: "textarea" },
      { name: "buttonText", label: "Button text", type: "text" },
      { name: "buttonUrl", label: "Button link", type: "url" },
    ],
    defaults: { heading: "Ready to get started?", text: "", buttonText: "Contact us", buttonUrl: "#" },
  },
  contact: {
    label: "Contact",
    description: "Email, phone, and address",
    fields: [
      { name: "heading", label: "Heading", type: "text" },
      { name: "email", label: "Email", type: "text" },
      { name: "phone", label: "Phone", type: "text" },
      { name: "address", label: "Address", type: "textarea" },
    ],
    defaults: { heading: "Contact", email: "", phone: "", address: "" },
  },
};

export function newBlock(type) {
  return { id: crypto.randomUUID(), type, props: structuredClone(BLOCK_TYPES[type].defaults) };
}

export function blockSummary(block) {
  const p = block.props || {};
  return p.heading || p.caption || p.alt || p.email || "";
}
