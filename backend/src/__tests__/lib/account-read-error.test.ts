import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { classifyAccountReadError } from "../../lib/stripe-connect-account";

const stripeErr = (
  Ctor: new (raw: never) => Error,
  statusCode: number,
  extra: Record<string, unknown> = {}
) => new Ctor({ type: "x", statusCode, ...extra } as never);

describe("classifyAccountReadError", () => {
  const cases: Array<[string, unknown, "ack" | "retry"]> = [
    ["500", stripeErr(Stripe.errors.StripeAPIError, 500), "retry"],
    ["503", stripeErr(Stripe.errors.StripeAPIError, 503), "retry"],
    ["429 rate limit", stripeErr(Stripe.errors.StripeRateLimitError, 429), "retry"],
    ["409 lock", stripeErr(Stripe.errors.StripeAPIError, 409), "retry"],
    ["401 bad or rotated key", stripeErr(Stripe.errors.StripeAuthenticationError, 401), "retry"],
    ["no status code (network)", new Error("socket hang up"), "retry"],
    [
      "connection error without a status",
      new Stripe.errors.StripeConnectionError({ type: "api_connection_error" } as never),
      "retry",
    ],
    ["null", null, "retry"],
    ["402 other 4xx status", stripeErr(Stripe.errors.StripeAPIError, 402), "retry"],
    ["422 other 4xx status", stripeErr(Stripe.errors.StripeAPIError, 422), "retry"],
    ["403", stripeErr(Stripe.errors.StripePermissionError, 403), "ack"],
    [
      "account_invalid code on a 400",
      stripeErr(Stripe.errors.StripeInvalidRequestError, 400, { code: "account_invalid" }),
      "ack",
    ],
    [
      "account_invalid_* code on a 403",
      stripeErr(Stripe.errors.StripePermissionError, 403, { code: "account_invalid_not_found" }),
      "ack",
    ],
    [
      "account_invalid_* code with no status",
      Object.assign(new Error("x"), { code: "account_invalid_something" }),
      "ack",
    ],
    ["404", stripeErr(Stripe.errors.StripeInvalidRequestError, 404), "ack"],
    [
      "resource_missing code",
      stripeErr(Stripe.errors.StripeInvalidRequestError, 400, { code: "resource_missing" }),
      "ack",
    ],
    [
      "resource_missing code with no status",
      Object.assign(new Error("x"), { code: "resource_missing" }),
      "ack",
    ],
    ["other 400", stripeErr(Stripe.errors.StripeInvalidRequestError, 400), "ack"],
    [
      "400 with an unrelated code",
      stripeErr(Stripe.errors.StripeInvalidRequestError, 400, { code: "parameter_invalid_empty" }),
      "ack",
    ],
    [
      "400 api_key code stays retry",
      stripeErr(Stripe.errors.StripeInvalidRequestError, 400, { code: "api_key_expired" }),
      "retry",
    ],
  ];

  it.each(cases)("%s", (_label, err, expected) => {
    expect(classifyAccountReadError(err)).toBe(expected);
  });
});
