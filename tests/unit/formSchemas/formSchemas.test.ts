import { describe, it, expect } from "vitest";
import type { ZodType } from "zod";
import {
  loginFormSchema,
  newPasswordRequestFormSchema,
  passwordRecoveryFormSchema,
  signupFormSchema,
} from "@/src/formSchemas";

// Players see these messages under the form fields. They must not change when zod does.
const messages = (schema: ZodType, value: unknown) => {
  const result = schema.safeParse(value);
  if (result.success) return [];
  return result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
};

const PASSWORD = "Secret123!";

describe("loginFormSchema", () => {
  const valid = { email: "player@example.com", password: PASSWORD, website: "" };

  it("accepts a valid login", () => {
    expect(loginFormSchema.safeParse(valid).success).toBe(true);
  });

  it("keeps its messages", () => {
    expect(messages(loginFormSchema, { ...valid, email: "x" })).toEqual([
      { path: "email", message: "Invalid email format" },
    ]);
    expect(messages(loginFormSchema, { ...valid, password: "" })).toEqual([
      { path: "password", message: "Password is required... Obviously" },
    ]);
    expect(messages(loginFormSchema, { ...valid, password: "a".repeat(101) })).toEqual([
      { path: "password", message: "Your password is not this long..." },
    ]);
  });
});

describe("newPasswordRequestFormSchema", () => {
  it("accepts an email and keeps its message", () => {
    expect(newPasswordRequestFormSchema.safeParse({ email: "a@b.co" }).success).toBe(true);
    expect(messages(newPasswordRequestFormSchema, { email: "a@b" })).toEqual([
      { path: "email", message: "Invalid email format" },
    ]);
  });
});

describe.each([
  ["passwordRecoveryFormSchema", passwordRecoveryFormSchema, {}],
  ["signupFormSchema", signupFormSchema, { userName: "player1", email: "player@example.com" }],
] as const)("%s", (_name, schema, extra) => {
  const valid = { ...extra, password: PASSWORD, confirmPassword: PASSWORD, website: "" };

  it("accepts matching valid passwords", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("keeps its password messages", () => {
    expect(messages(schema, { ...valid, password: "Ab1!", confirmPassword: "Ab1!" })).toEqual([
      { path: "password", message: "Password must be at least 8 characters" },
      { path: "confirmPassword", message: "Password must be at least 8 characters" },
    ]);
    const long = "a".repeat(101);
    expect(messages(schema, { ...valid, password: long, confirmPassword: long })).toEqual([
      { path: "password", message: "Password must be less than 100 characters" },
      { path: "confirmPassword", message: "Password must be less than 100 characters" },
    ]);
    expect(messages(schema, { ...valid, confirmPassword: "Different123!" })).toEqual([
      { path: "confirmPassword", message: "Passwords don't match" },
    ]);
    const accented = "Password1ü";
    expect(messages(schema, { ...valid, password: accented, confirmPassword: accented })).toEqual([
      { path: "password", message: "Password can only contain letters, numbers, and special characters" },
      { path: "confirmPassword", message: "Password can only contain letters, numbers, and special characters" },
    ]);
  });
});

describe("signupFormSchema username", () => {
  const valid = {
    userName: "player1",
    email: "player@example.com",
    password: PASSWORD,
    confirmPassword: PASSWORD,
  };

  it("keeps its messages", () => {
    expect(messages(signupFormSchema, { ...valid, userName: "ab" })).toEqual([
      { path: "userName", message: "Username is required" },
    ]);
    expect(messages(signupFormSchema, { ...valid, userName: "a".repeat(21) })).toEqual([
      { path: "userName", message: "Username must be less than 20 characters" },
    ]);
    expect(messages(signupFormSchema, { ...valid, userName: "bad name" })).toEqual([
      { path: "userName", message: "Username can only contain letters and numbers" },
    ]);
    expect(messages(signupFormSchema, { ...valid, email: "nope" })).toEqual([
      { path: "email", message: "Invalid email format" },
    ]);
  });
});
