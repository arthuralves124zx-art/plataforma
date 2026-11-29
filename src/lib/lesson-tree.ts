/** Um vídeo cujo título contém "exemplo" é subaula da última aula fonte anterior. */
export function isExampleTitle(title: string): boolean {
  return title.toLowerCase().includes("exemplo");
}
