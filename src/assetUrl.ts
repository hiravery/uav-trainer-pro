export function assetUrl(path: string): string {
  return new URL(path, document.baseURI).toString();
}
