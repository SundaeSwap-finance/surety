(host) => {
  const nodes = new Map();
  const node = (id) => {
    if (id === -1) return null;
    if (!nodes.has(id)) nodes.set(id, new Element(id));
    return nodes.get(id);
  };

  class Element {
    constructor(id) {
      this.id_ = id;
    }
    querySelector(selector) {
      return node(host.query(this.id_, String(selector)));
    }
    querySelectorAll(selector) {
      return JSON.parse(host.all(this.id_, String(selector))).map(node);
    }
    get children() {
      return JSON.parse(host.children(this.id_)).map(node);
    }
    get childElementCount() {
      return this.children.length;
    }
    get firstChild() {
      return node(host.firstChild(this.id_));
    }
    appendChild(child) {
      host.append(this.id_, child.id_);
      return child;
    }
    replaceChild(child, previous) {
      host.replace(this.id_, child.id_, previous.id_);
      return previous;
    }
    get classList() {
      return {
        add: (...tokens) => host.addClass(this.id_, ...tokens.map(String)),
        remove: (...tokens) => host.removeClass(this.id_, ...tokens.map(String)),
        contains: (token) => host.hasClass(this.id_, String(token)),
      };
    }
    get style() {
      return {
        setProperty: (name, value, priority = "") => host.setStyle(this.id_, String(name), String(value), String(priority)),
        getPropertyValue: (name) => host.getStyle(this.id_, String(name)),
      };
    }
    getAttribute(name) {
      return host.attribute(this.id_, String(name));
    }
    setAttribute(name, value) {
      host.attribute(this.id_, String(name), String(value));
    }
    removeAttribute(name) {
      host.attribute(this.id_, String(name), null);
    }
    addEventListener(type, callback) {
      host.listen(this.id_, String(type), (target, preventDefault) => {
        const event = { type, target: node(target), currentTarget: this, preventDefault };
        return callback.call(this, event);
      });
    }
  }
  for (const property of [
    "value",
    "type",
    "name",
    "id",
    "textContent",
    "innerText",
    "innerHTML",
    "disabled",
    "readOnly",
    "checked",
    "hidden",
    "className",
    "tagName",
  ]) {
    Object.defineProperty(Element.prototype, property, {
      get() {
        return host.get(this.id_, property);
      },
      set(value) {
        host.set(this.id_, property, value);
      },
    });
  }
  for (const type of ["click", "input", "submit", "change"]) {
    Object.defineProperty(Element.prototype, "on" + type, {
      set(fn) {
        this.addEventListener(type, fn);
      },
    });
  }
  const document = node(0);
  document.body = document.querySelector("body");
  document.getElementById = (id) => node(host.id(String(id)));
  document.createElement = (name) => node(host.create(String(name)));
  document.createTextNode = (text) => node(host.textNode(String(text)));
  const View = Uint8Array;
  const isView = ArrayBuffer.isView;
  const getter = (prototype, key) => Function.call.bind(Object.getOwnPropertyDescriptor(prototype, key).get);
  const range = (prototype) => {
    const buffer = getter(prototype, "buffer");
    const offset = getter(prototype, "byteOffset");
    const size = getter(prototype, "byteLength");
    return (view) => new View(buffer(view), offset(view), size(view));
  };
  const typedArray = Object.getPrototypeOf(View.prototype);
  const bufferOf = getter(typedArray, "buffer");
  const typedBytes = range(typedArray);
  const dataBytes = range(DataView.prototype);
  const bytes = (source) => {
    if (!isView(source)) return source;
    let view;
    try {
      view = typedBytes(source);
    } catch {
      view = dataBytes(source);
    }
    return bufferOf(new View(view));
  };
  class Module {
    constructor(source) {
      host.compile(this, bytes(source));
    }
  }
  class Instance {
    constructor(module) {
      this.exports = host.instantiate(module);
    }
  }
  const WebAssembly = {
    Module,
    Instance,
    validate: (source) => host.validate(bytes(source)),
    compile: async (source) => new Module(source),
    compileStreaming: async (response) => new Module(await (await response).arrayBuffer()),
    instantiate: async (source) => {
      if (source instanceof Module) return new Instance(source);
      const module = new Module(source);
      return { module, instance: new Instance(module) };
    },
    instantiateStreaming: async (response) => WebAssembly.instantiate(await (await response).arrayBuffer()),
  };
  Object.assign(globalThis, {
    window: globalThis,
    self: globalThis,
    document,
    Element,
    WebAssembly,
    console: { log: host.log, error: host.error, warn() {}, info() {}, debug() {} },
    setTimeout: (fn, delay = 0, ...args) => host.timeout(() => fn(...args), Number(delay)),
    clearTimeout: host.cancel,
    queueMicrotask: (fn) => Promise.resolve().then(fn),
    fetch: async (url) => {
      const path = String(url);
      const buffer = host.fetch(path);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => buffer.slice(0),
        text: async () => host.text(path),
        json: async () => JSON.parse(host.text(path)),
      };
    },
  });
};
