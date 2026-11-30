import type { APIRoute } from 'astro';
import { handleScheduleAdmin } from '../../lib/discord-schedule.mjs';
export const prerender = false;
export const POST: APIRoute = ({ request }) => handleScheduleAdmin(request, process.env);
