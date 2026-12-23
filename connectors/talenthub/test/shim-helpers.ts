/**
 * The page as TalentHub sent it, from the page the hub gives the card: the hub's own `<script>` (the first one, which
 * the build guarantees holds no "</script") is cut out. Fails if the page does not start with it where it should.
 */
export function withoutShim(html: string): string {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start) + '</script>'.length;
  if (start < 0 || end < start) throw new Error('no shim in the page');
  return html.slice(0, start) + html.slice(end);
}
