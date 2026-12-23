import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";

export async function shareText(name: string, text: string, mimeType: string): Promise<void> {
  const f = new File(Paths.cache, name);
  await f.write(text);
  await Sharing.shareAsync(f.uri, { mimeType });
}
export async function sharePdf(html: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
}
export const print = (html: string): Promise<void> => Print.printAsync({ html });
export async function pickText(): Promise<string | null> {
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
  return r.canceled || !r.assets[0] ? null : new File(r.assets[0].uri).text();
}
