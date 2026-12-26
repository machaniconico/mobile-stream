import { readFileSync } from "node:fs";
import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtInStreamTemplates } from "../domain/streamTemplates";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";
import { StudioTemplatesPanel } from "./StudioTemplatesPanel";

vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useId: () => "template-details",
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in values)) values[index] = initial;
    return [values[index], (value: unknown) => { values[index] = value; }];
  }
}));

const values: unknown[] = [];
let cursor = 0;

type Props = { children?: ReactNode; [key: string]: any };
const hosts = (node: ReactNode): Array<{ type: string; props: Props }> => {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!isValidElement<Props>(node)) return [];
  const children = hosts(node.props.children);
  return typeof node.type === "string" ? [{ type: node.type, props: node.props }, ...children] : children;
};

const binding = (overrides: Partial<StreamTemplatesBinding> = {}): StreamTemplatesBinding => ({
  custom: [{ id: "custom", name: "MY TEMPLATE", title: "Title", description: "" }],
  locked: false,
  canUndo: true,
  message: "",
  apply: vi.fn(),
  undo: vi.fn(),
  save: vi.fn(() => true),
  remove: vi.fn(),
  ...overrides
});

const render = (streamTemplates: StreamTemplatesBinding) => {
  cursor = 0;
  const elements = hosts(StudioTemplatesPanel({ streamTemplates }));
  return {
    elements,
    element: (type: string) => elements.find((element) => element.type === type)?.props,
    button: (label: string) => elements.find(({ type, props }) =>
      type === "button" && (props["aria-label"] ?? props.children) === label
    )?.props
  };
};

beforeEach(() => { values.length = 0; });

describe("web stream template panel", () => {
  it("mounts beside backup only when the binding is present", () => {
    const source = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/<StudioBackupPanel [^>]+\/>\}\s+\{streamTemplates && <StudioTemplatesPanel streamTemplates=\{streamTemplates\} \/>\}/);
  });

  it("starts closed and applies or deletes by template ID", () => {
    const streamTemplates = binding();
    const collapsed = render(streamTemplates);
    expect(collapsed.button("配信テンプレート")).toMatchObject({
      "aria-expanded": false, "aria-controls": "template-details"
    });
    expect(collapsed.element("input")).toBeUndefined();
    collapsed.button("配信テンプレート")?.onClick();

    const open = render(streamTemplates);
    expect(open.button("配信テンプレート")?.["aria-expanded"]).toBe(true);
    for (const template of builtInStreamTemplates) {
      expect(open.button(`${template.name}を削除`)).toBeUndefined();
      open.button(`${template.name}を適用`)?.onClick();
    }
    open.button("MY TEMPLATEを適用")?.onClick();
    open.button("MY TEMPLATEを削除")?.onClick();
    open.button("テンプレートの適用を取り消す")?.onClick();
    expect(vi.mocked(streamTemplates.apply).mock.calls).toEqual(
      [...builtInStreamTemplates.map(({ id }) => [id]), ["custom"]]
    );
    expect(streamTemplates.remove).toHaveBeenCalledExactlyOnceWith("custom");
    expect(streamTemplates.undo).toHaveBeenCalledOnce();
  });

  it("locks Apply and Undo while still saving raw input, retaining the draft on rejection", () => {
    const save = vi.fn(() => false).mockReturnValueOnce(false).mockReturnValueOnce(true);
    const streamTemplates = binding({ locked: true, message: "保存できません。", save });
    render(streamTemplates).button("配信テンプレート")?.onClick();
    const open = render(streamTemplates);
    const apply = open.button("MY TEMPLATEを適用");
    const undo = open.button("テンプレートの適用を取り消す");
    expect(apply?.disabled).toBe(true);
    expect(undo?.disabled).toBe(true);
    apply?.onClick();
    undo?.onClick();
    expect(streamTemplates.apply).not.toHaveBeenCalled();
    expect(streamTemplates.undo).not.toHaveBeenCalled();
    expect(open.button("MY TEMPLATEを削除")?.disabled).toBeUndefined();
    expect(open.element("input")?.maxLength).toBeUndefined();
    expect(open.element("input")?.placeholder).toBe("例：週末雑談枠");
    expect(open.button("保存")?.disabled).toBe(true);
    expect(open.elements.find(({ props }) => props.role === "status")?.props).toMatchObject({
      "aria-live": "polite", children: "保存できません。"
    });

    const event = { preventDefault: vi.fn() };
    open.element("input")?.onChange({ target: { value: " 　" } });
    const blank = render(streamTemplates);
    expect(blank.button("保存")?.disabled).toBe(true);
    blank.element("form")?.onSubmit({ preventDefault: vi.fn() });
    expect(save).not.toHaveBeenCalled();

    const name = "x".repeat(60);
    blank.element("input")?.onChange({ target: { value: name } });
    expect(render(streamTemplates).button("保存")?.disabled).toBe(false);
    render(streamTemplates).element("form")?.onSubmit(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledExactlyOnceWith(name);
    expect(render(streamTemplates).element("input")?.value).toBe(name);
    render(streamTemplates).element("form")?.onSubmit(event);
    expect(render(streamTemplates).element("input")?.value).toBe("");
    expect(render(streamTemplates).button("保存")?.disabled).toBe(true);
  });
});
