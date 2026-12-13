import type { Document, Element, HTMLInputElement, Node } from "happy-dom";
import type { QuickJSHandle } from "quickjs-emscripten-core";
import { Rejected } from "../run";
import type { HostApi, Runtime } from "./runtime";

const creatable = new Set([
  "article",
  "b",
  "button",
  "code",
  "div",
  "em",
  "fieldset",
  "form",
  "h1",
  "h2",
  "h3",
  "input",
  "label",
  "li",
  "ol",
  "output",
  "p",
  "section",
  "small",
  "span",
  "strong",
  "textarea",
  "ul",
]);

const readable = new Set([
  "tagName",
  "type",
  "value",
  "id",
  "name",
  "textContent",
  "innerText",
  "innerHTML",
  "className",
  "disabled",
  "readOnly",
  "checked",
  "hidden",
]);

/** The guest receives numeric references. Only the observer owns the actual DOM nodes. */
export const dom = (document: Document, runtime: Runtime): HostApi => {
  const { vm } = runtime;
  const nodes: Node[] = [document];
  const id = (node: Node | null) => {
    if (!node) return -1;
    const index = nodes.indexOf(node);
    if (index !== -1) return index;
    if (nodes.length > 4096) throw new Rejected("Too many DOM elements");
    return nodes.push(node) - 1;
  };
  const node = (index: QuickJSHandle) => {
    const key = vm.getNumber(index);
    if (!Number.isSafeInteger(key) || !nodes[key]) throw new Rejected("Unknown DOM node");
    return nodes[key];
  };
  const element = (index: QuickJSHandle) => {
    const value = node(index);
    if (value.nodeType !== 1) throw new Rejected("Expected an element");
    return value as HTMLInputElement;
  };
  const parent = (index: QuickJSHandle) => (node(index) === document ? document : element(index));
  const child = (index: QuickJSHandle) => {
    const value = node(index);
    if (value.nodeType !== 1 && value.nodeType !== 3) throw new Rejected("Expected an element or text node");
    return value;
  };
  const getKey = (property: QuickJSHandle) => {
    const key = vm.getString(property);
    if (!readable.has(key)) throw new Rejected("Unsupported DOM property");
    return key as keyof HTMLInputElement;
  };

  return {
    query: (index, selector) => vm.newNumber(id(parent(index).querySelector(vm.getString(selector)))),
    all: (index, selector) => vm.newString(JSON.stringify([...parent(index).querySelectorAll(vm.getString(selector))].map(id))),
    id: (name) => vm.newNumber(id(document.getElementById(vm.getString(name)))),
    create: (name) => {
      const tag = vm.getString(name).toLowerCase();
      if (!creatable.has(tag)) throw new Rejected(`Unsupported element for createElement: ${tag}`);
      return vm.newNumber(id(document.createElement(tag)));
    },
    textNode: (text) => vm.newNumber(id(document.createTextNode(vm.getString(text)))),
    children: (index) => vm.newString(JSON.stringify([...element(index).children].map(id))),
    firstChild: (index) => vm.newNumber(id(node(index).firstChild)),
    append: (index, item) => {
      element(index).appendChild(child(item));
    },
    replace: (index, item, previous) => {
      element(index).replaceChild(child(item), child(previous));
    },
    addClass: (index, ...tokens) => element(index).classList.add(...tokens.map((token) => vm.getString(token))),
    removeClass: (index, ...tokens) => element(index).classList.remove(...tokens.map((token) => vm.getString(token))),
    hasClass: (index, token) => (element(index).classList.contains(vm.getString(token)) ? vm.true : vm.false),
    setStyle: (index, name, value, priority) => {
      const level = vm.getString(priority).toLowerCase();
      if (level === "" || level === "important") element(index).style.setProperty(vm.getString(name), vm.getString(value), level);
    },
    getStyle: (index, name) => vm.newString(element(index).style.getPropertyValue(vm.getString(name))),
    get: (index, property) => {
      const key = getKey(property);
      const value = key === "textContent" ? child(index).textContent : element(index)[key];
      if (typeof value === "boolean") return value ? vm.true : vm.false;
      return value == null ? vm.undefined : vm.newString(String(value));
    },
    set: (index, property, value) => {
      const key = getKey(property);
      if (key === "textContent") {
        child(index).textContent = vm.getString(value);
        return;
      }
      const target = element(index);
      if (key === "tagName") throw new Rejected("Cannot set tagName");
      Reflect.set(target, key, typeof target[key] === "boolean" ? Boolean(vm.dump(value)) : vm.getString(value));
    },
    attribute: (index, key, value) => {
      const target = element(index);
      const name = vm.getString(key);
      if (value === undefined) {
        const result = target.getAttribute(name);
        return result === null ? vm.null : vm.newString(result);
      }
      if (vm.eq(value, vm.null)) target.removeAttribute(name);
      else target.setAttribute(name, vm.getString(value));
    },
    listen: (index, type, callback) => {
      const listener = runtime.keep(callback);
      node(index).addEventListener(vm.getString(type), (event) =>
        runtime.guard(() => {
          const target = vm.newNumber(id(event.target as Element));
          const prevent = vm.newFunction("preventDefault", () => event.preventDefault());
          try {
            vm.unwrapResult(vm.callFunction(listener, vm.undefined, target, prevent)).dispose();
          } finally {
            target.dispose();
            prevent.dispose();
          }
        }),
      );
    },
  };
};
