export async function shareText(name: string, text: string, mimeType: string): Promise<void> {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mimeType }));
  a.download = name;
  a.click();
}
export async function print(html: string): Promise<void> {
  const w = window.open("", "_blank");
  w?.document.write(html);
  w?.print();
}
export const sharePdf = print;
export const pickText = async (): Promise<string | null> => null;
