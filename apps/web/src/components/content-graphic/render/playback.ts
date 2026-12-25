export function graphicPlaybackUrl(
  url: string,
  mime: string,
  reducedMotion: boolean,
): string {
  if (mime !== "image/gif" || !reducedMotion || /[?&]static=1(?:&|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}static=1`;
}
