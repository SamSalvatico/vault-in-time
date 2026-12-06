import type { FastifyInstance } from "fastify";
import { bodySchema } from "../../access-http.ts";
import { appLanguagePath, readAppLanguage, saveAppLanguage } from "../../app-language-preference.ts";
import type { RouteOptions } from "../../routes.ts";

export default async function (app: FastifyInstance, { appLanguagePreference: preference }: RouteOptions) {
  app.get(appLanguagePath, async () => preference
    ? { mode: "installation", language: await readAppLanguage(preference) }
    : { mode: "browser" });

  app.put<{ Body: { language: "en" | "it" } }>(appLanguagePath, {
    schema: bodySchema({ language: { type: "string", enum: ["en", "it"] } }),
  }, async (request, reply) => {
    if (!preference) return reply.header("Allow", "GET").code(405).send();
    await saveAppLanguage(preference.path, request.body.language);
    return reply.code(204).send();
  });
}
