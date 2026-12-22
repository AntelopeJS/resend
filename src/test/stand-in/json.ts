import type { JsonObject, JsonValue } from "@antelopejs/interface-email";

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === "string";
}

export function isTemplateValue(value: unknown): value is number | string {
  return typeof value === "string" || typeof value === "number";
}

export type Payload = JsonObject | JsonObject[];

export function isPayload(value: unknown): value is Payload {
  return Array.isArray(value) ? value.every(isObject) : isObject(value);
}

export function toList(value: JsonValue | undefined): JsonValue[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}
