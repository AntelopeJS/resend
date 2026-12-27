import assert from "node:assert/strict";
import { SendTemplate } from "@antelopejs/interface-email";

import { SENDER, TEMPLATE_ID, inbox } from "./support/target";
import { reconfigure, standIn, useResend, useStandIn } from "./support/suite";

const TO = { to: inbox("template") };

describe("SendTemplate", () => {
  useResend();

  it("sends an inline template", async () => {
    const result = await SendTemplate({
      ...TO,
      subject: "Hello",
      template: { content: "<p>Hello {{ name }}</p>", type: "html" },
      variables: { name: "Ada" },
    });

    assert.equal(result.success, true, result.error?.message);
  });

  it("sends a hosted template by its ID", async function () {
    if (!TEMPLATE_ID) {
      this.skip();
    }
    const result = await SendTemplate({
      ...TO,
      subject: "Your order",
      template: { id: TEMPLATE_ID },
      variables: { PRODUCT: "Macintosh", PRICE: 499 },
    });

    assert.equal(result.success, true, result.error?.message);
    assert.ok(result.messageId);
  });
});

describe("SendTemplate on the wire", () => {
  useStandIn();

  for (const type of ["html", "text"] as const) {
    it(`renders an inline ${type} template into that part only`, async () => {
      await SendTemplate({
        ...TO,
        subject: "Hello",
        template: { content: "Hello {{ name }}, {{ other }}", type },
        variables: { name: "Ada" },
        tags: ["welcome"],
      });

      assert.deepEqual(standIn().emails, [
        {
          from: `Suite <${SENDER}>`,
          to: [inbox("template")],
          subject: "Hello",
          [type]: "Hello Ada, {{ other }}",
          tags: [{ name: "welcome", value: "true" }],
        },
      ]);
    });
  }

  it("renders an inline template that holds its id as undefined", async () => {
    const result = await SendTemplate({
      ...TO,
      subject: "Hello",
      template: { id: undefined, content: "Hello", type: "text" },
    });

    assert.equal(result.success, true, result.error?.message);
    assert.equal(standIn().emails[0]?.text, "Hello");
  });

  it("leaves the sender and the subject to a hosted template that has them", async () => {
    reconfigure({ defaultSender: undefined });

    const result = await SendTemplate({
      ...TO,
      template: { id: "order-confirmation" },
      variables: { PRICE: 499 },
    });

    assert.equal(result.success, true, result.error?.message);
    assert.deepEqual(standIn().emails, [
      {
        to: [inbox("template")],
        template: { id: "order-confirmation", variables: { PRICE: 499 } },
      },
    ]);
  });

  it("returns Resend's refusal when neither the call nor the template has a subject", async () => {
    const result = await SendTemplate({ ...TO, template: { id: "bare" } });

    assert.equal(result.error?.code, "missing_required_field");
  });

  it("returns Resend's refusal of an unknown template and of a missing variable", async () => {
    const unknown = await SendTemplate({ ...TO, template: { id: "nope" } });
    const incomplete = await SendTemplate({
      ...TO,
      template: { id: "order-confirmation" },
    });

    assert.equal(unknown.error?.code, "validation_error");
    assert.match(incomplete.error?.message ?? "", /PRICE/);
  });

  it("refuses per-recipient variables and a template version, before any request", async () => {
    const template = { content: "Hi", type: "text" } as const;
    const personal = await SendTemplate({
      ...TO,
      subject: "Hi",
      template,
      recipientVariables: { [inbox("template")]: { name: "Ada" } },
    });
    const versioned = await SendTemplate({
      ...TO,
      template: { id: "order-confirmation", version: "2" },
    });

    assert.equal(personal.error?.field, "recipientVariables");
    assert.equal(versioned.error?.field, "template.version");
    assert.equal(standIn().requests.length, 0);
  });

  it("returns a failure when a variable cannot be read", async () => {
    const result = await SendTemplate({
      ...TO,
      subject: "Hello",
      template: { content: "{{ name }}", type: "text" },
      variables: {
        get name(): never {
          throw new Error("unreadable variable");
        },
      },
    });

    assert.equal(result.error?.code, "SEND_FAILED");
    assert.equal(standIn().requests.length, 0);
  });
});
