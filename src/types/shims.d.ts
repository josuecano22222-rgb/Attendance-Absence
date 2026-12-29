declare module 'arabic-reshaper' {
  const reshaper: { convertArabic(text: string): string; convertArabicBack(text: string): string };
  export default reshaper;
  export const convertArabic: (text: string) => string;
  export const convertArabicBack: (text: string) => string;
}
