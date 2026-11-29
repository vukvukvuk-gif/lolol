import type { APIRoute } from "astro";
import { handleDiscordInteraction } from "../../lib/discord-interactions.mjs";

export const prerender = false;
export const POST: APIRoute = ({ request }) => handleDiscordInteraction(request, process.env);
