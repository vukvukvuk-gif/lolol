import type { APIRoute } from 'astro';
import { handleScheduleCron } from '../../lib/discord-schedule.mjs';
export const prerender = false;
export const GET: APIRoute = ({ request }) => handleScheduleCron(request, process.env);
