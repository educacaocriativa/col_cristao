// Biblioteca de Materiais Adaptados — tipos, rótulos e regras da tela.
// Mesmos tipos de adaptação do SuperPro. A API confere os ids e as séries em
// backend/src/utils/adaptedProfiles.ts: mudou aqui, mude lá.
import { OTHER_CONDITIONS } from "./pei";

export interface AdaptedCollection { id: string; name: string; active: boolean; cover: string | null; count: number }
/** Um PDF: uma lição de um livro num tipo de adaptação. */
export interface AdaptedItem {
  id: string; profile: string; filename: string; size_bytes: number;
  collection_id: string;
  book_id: string; title: string; grade: string; subject: string; book_active: boolean;
  lesson_id: string; lesson: string; lesson_active: boolean;
}
export interface AdaptedCatalog { collections: AdaptedCollection[]; items: AdaptedItem[] }
export interface AdaptedSchool { id: string; name: string; city: string; state: string; active: boolean; granted: boolean }
/** Primeiro nível desativado onde o PDF enviado entrou. */
export type AdaptedInactive = "colecao" | "livro" | "licao" | null;

export interface ProfileOption { id: string; label: string; group: string }

const slug = (label: string) =>
  label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const PROFILE_OPTIONS: ProfileOption[] = [
  { id: "tea1", label: "TEA nível 1", group: "Perfis" },
  { id: "tea2", label: "TEA nível 2", group: "Perfis" },
  { id: "tea3", label: "TEA nível 3", group: "Perfis" },
  { id: "tdah", label: "TDAH", group: "Perfis" },
  { id: "baixa_visao", label: "Baixa visão", group: "Perfis" },
  { id: "dislexia", label: "Dislexia", group: "Perfis" },
  { id: "personalizado", label: "Personalizado", group: "Perfis" },
  { id: "giftedness", label: "Superdotação / altas habilidades", group: "Perfis" },
  { id: "typical", label: "Sem diagnóstico específico", group: "Perfis" },
  ...OTHER_CONDITIONS.filter((l) => l !== "Baixa visão").map((l) => ({ id: `other:${slug(l)}`, label: l, group: "Outros — PEI" })),
];
export const PROFILE_GROUPS = [...new Set(PROFILE_OPTIONS.map((o) => o.group))];
export const profileLabel = (id: string) => PROFILE_OPTIONS.find((o) => o.id === id)?.label ?? id;

export const GRADES = [
  "Infantil II", "Infantil III", "Infantil IV", "Infantil V",
  "1º ano", "2º ano", "3º ano", "4º ano", "5º ano", "6º ano", "7º ano", "8º ano", "9º ano",
  "1ª série EM", "2ª série EM", "3ª série EM",
];
export const byGrade = (a: string, b: string) => GRADES.indexOf(a) - GRADES.indexOf(b);
/** "Lição 2" antes de "Lição 10". */
export const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });
/** Para buscar sem diferenciar maiúsculas nem acentos. */
export const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const MAX_PDF_MB = 300;
export const MAX_COVER_MB = 5;
export const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

export const formatSize = (bytes: number) => bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`
  : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("pt-BR")} KB`;

/** O que impede o arquivo de subir, ou "" se ele pode ir. Mesmas mensagens da API. */
export const pdfProblem = (f: File) => f.type !== "application/pdf" ? "Envie a lição adaptada em PDF."
  : f.size > MAX_PDF_MB * 1024 * 1024 ? `O PDF passa do limite de ${MAX_PDF_MB} MB. Envie um arquivo menor.` : "";
export const coverProblem = (f: File) => !COVER_TYPES.includes(f.type) ? "Envie a foto em JPG, PNG ou WebP."
  : f.size > MAX_COVER_MB * 1024 * 1024 ? `A foto passa do limite de ${MAX_COVER_MB} MB. Envie uma imagem menor.` : "";
