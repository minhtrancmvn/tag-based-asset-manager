import { invoke } from "@tauri-apps/api/core";

const MAX_LENGTH = 2048;

/**
 * The full normalized address of a link found in a file, or null for anything but a plain http or https address. The
 * result is what the user is shown before opening it: other alphabets in the host name appear in their `xn--` form.
 */
export function safeWebLink(address: string): string | null {
  if (address.length > MAX_LENGTH || !URL.canParse(address)) return null;
  const url = new URL(address);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "" || url.username !== "" || url.password !== "") return null;
  return url.href.length <= MAX_LENGTH ? url.href : null;
}

/** Opens an address in the default browser. Native checks it again. Call only after the user confirmed it. */
export function openWebLink(url: string): Promise<void> {
  return invoke<void>("open_web_link", { url });
}
