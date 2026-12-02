import { ApiError } from "../errors.js";
import { blocked, fail } from "./ratelimit.js";

// Wrong passwords only are counted, so people (and checks) who type it right are never slowed down.
const MIN = 60_000;
const RULES = (ip: string, email: string): Array<[string, number, number]> => [
  [`bad:${ip}:${email}`, 5, 15 * MIN],   // one person guessing one account
  [`bad-ip:${ip}`, 20, 15 * MIN],        // one address trying many accounts
  [`bad-mail:${email}`, 30, 60 * MIN],   // many addresses trying one account
];
export function checkGuessing(ip: string, email: string): void {
  if (RULES(ip, email.toLowerCase()).some(([k, max, w]) => blocked(k, max, w)))
    throw new ApiError(429, "too_many", "Too many wrong tries. Wait 15 minutes and try again.");
}
export function recordGuess(ip: string, email: string): void {
  for (const [k] of RULES(ip, email.toLowerCase())) fail(k);
}
