import type { FastifyInstance } from "fastify";
import { DomainError } from "@financial-life/domain/contracts";
export default async function requestPolicy(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/")) return;
    if (
      ["POST", "PATCH", "PUT"].includes(request.method) &&
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers["content-type"] || "",
      )
    )
      return reply
        .code(415)
        .send({
          code: "json_required",
          errors: [{ message: "Send application/json" }],
        });
  });
  app.setErrorHandler((error, request, reply) => {
    if(error instanceof DomainError && error.status===429)reply.header("Retry-After",30);
    if (error instanceof DomainError)
      return reply
        .code(error.status)
        .send({ code: error.code, errors: error.errors });
    const e = error as Error & {
      code?: string;
      statusCode?: number;
      validation?: {
        instancePath: string;
        keyword?: string;
        message?: string;
        params?: { missingProperty?: string; additionalProperty?: string };
      }[];
    };
    if (e.validation)
      return reply.code(400).send({
        code: "invalid_request",
        errors: e.validation.map((v) => {
          const match = /^\/rows\/(\d+)(?:\/(.*))?/.exec(v.instancePath);
          return {
            row: match ? Number(match[1]) + 1 : undefined,
            field:
              v.params?.missingProperty ||
              v.params?.additionalProperty ||
              match?.[2] ||
              v.instancePath.slice(1),
            message: v.message || "Invalid value",
            messageKey: ({
              required: "inputRequired",
              additionalProperties: "inputUnsupportedField",
              enum: "inputUnsupportedValue",
              type: "inputWrongType",
              pattern: "inputWrongFormat",
            } as Record<string, string>)[v.keyword ?? ""],
          };
        }),
      });
    if (e.code?.startsWith("SQLITE_CONSTRAINT"))
      return reply
        .code(409)
        .send({
          code: "conflict",
          errors: [
            {
              message: e.code.includes("FOREIGNKEY")
                ? "This record is referenced. Handle dependent records before deleting."
                : "A record with this name, ISIN or observation date already exists. Edit the existing record.",
            },
          ],
        });
    if (e.statusCode && e.statusCode < 500)
      return reply
        .code(e.statusCode)
        .send({ code: "invalid_request", errors: [{ message: e.message }] });
    request.log.error(error);
    return reply
      .code(500)
      .send({
        code: "server_error",
        errors: [
          {
            message:
              "The record was not saved. Try again; your draft is intact.",
          },
        ],
      });
  });
}
