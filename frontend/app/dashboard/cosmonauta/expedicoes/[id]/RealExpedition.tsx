"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { atividadesApi } from "../../../../_lib/api";
import { useQuery } from "../../../../_lib/useQuery";
import { getStoredUser } from "../../../../_lib/auth";
import MultipleChoice from "../../../_components/questions/MultipleChoice";
import TrueFalse from "../../../_components/questions/TrueFalse";

// ── Tipos vindos do servidor (sem gabarito) ─────────────────
interface ApiAlternative { id: string; label: string; text: string; order_index: number }
interface ApiQuestion {
  id: string;
  question_type: string;
  difficulty: "facil" | "medio" | "dificil" | null;
  command: string;
  context: string | null;
  score: number;
  alternatives: ApiAlternative[];
}
interface ApiActivity {
  id: string;
  title: string;
  description: string | null;
  subject_name: string;
  subject_color: string;
  max_score: number;
  coins_reward: number | null;
  time_limit_minutes: number | null;
  questions: ApiQuestion[];
  /** Total de questões (com tempo limite, as questões só vêm depois de iniciar). */
  question_count?: number;
  needs_start?: boolean;
  time_left_seconds?: number | null;
  studentResult: { status: string; final_score: number | null; finished_at: string | null } | null;
}
interface SubmitResult {
  finalScore: number;
  maxScore: number;
  coinsAwarded: number;
  correctCount: number;
  totalQuestions: number;
  late?: boolean;
}

const DIFF_CONFIG = {
  facil:   { label: "Fácil",   color: "#34d399", bg: "rgba(52,211,153,0.12)"   },
  medio:   { label: "Médio",   color: "#fbbf24", bg: "rgba(251,191,36,0.12)"   },
  dificil: { label: "Difícil", color: "#f87171", bg: "rgba(248,113,113,0.12)" },
};

const GOLD_BUTTON = { background: "linear-gradient(135deg,#f0c040,#eab308)", color: "#0a1638", fontFamily: "'Space Grotesk',sans-serif" };

// Respostas em andamento, neste navegador, até a entrega: recarregar a página não perde nada.
// A chave leva o aluno, para não misturar contas no mesmo computador.
const draftKey = (activityId: string) => `cc_expedition_${getStoredUser()?.id ?? ""}_${activityId}`;

/** Só volta o que ainda existe: a expedição pode ter sido editada. */
function loadAnswers(activityId: string, questions: ApiQuestion[]): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey(activityId)) ?? "{}") as Record<string, string>;
    return Object.fromEntries(questions
      .filter((q) => q.alternatives.some((a) => a.id === saved[q.id]))
      .map((q) => [q.id, saved[q.id]]));
  } catch { return {}; }
}
function saveAnswers(activityId: string, answers: Record<string, string>) {
  try { localStorage.setItem(draftKey(activityId), JSON.stringify(answers)); } catch { /* sem armazenamento */ }
}
function clearAnswers(activityId: string) {
  try { localStorage.removeItem(draftKey(activityId)); } catch { /* sem armazenamento */ }
}

function formatScore(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ",");
}

function CenterCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-full flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-3xl overflow-hidden text-center"
        style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(240,192,64,0.2)" }}>
        {children}
      </div>
    </div>
  );
}

export default function RealExpedition({ id }: { id: string }) {
  const router = useRouter();
  const { data: activity, loading, error, refetch } = useQuery<ApiActivity>(
    () => atividadesApi.get(id) as Promise<ApiActivity>,
    [id]
  );

  const [started, setStarted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  // Sempre a versão mais recente das respostas (usada pelo envio automático do cronômetro)
  const answersRef = useRef(answers);
  useEffect(() => { answersRef.current = answers; }, [answers]);
  const sentRef = useRef(false);

  const submit = useCallback(async () => {
    if (!activity || sentRef.current) return;
    sentRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const responses = activity.questions.map((q) => ({
        question_id: q.id,
        alternative_id: answersRef.current[q.id] ?? null,
      }));
      const r = await atividadesApi.submeter(activity.id, { responses }) as SubmitResult;
      setResult(r);
      clearAnswers(activity.id);
    } catch (err) {
      sentRef.current = false;
      setSubmitError(err instanceof Error ? err.message : "Erro ao enviar.");
    } finally {
      setSubmitting(false);
    }
  }, [activity]);

  // Cronômetro: entrega sozinho quando o tempo acaba
  useEffect(() => {
    if (!started || result || remaining === null) return;
    if (remaining <= 0) { submit(); return; }
    const t = setTimeout(() => setRemaining((s) => (s === null ? s : s - 1)), 1000);
    return () => clearTimeout(t);
  }, [started, result, remaining, submit]);

  if (loading) {
    return <div className="p-8 text-sm" style={{ color: "rgba(255,255,255,0.5)" }}>Carregando expedição…</div>;
  }

  if (error || !activity) {
    return (
      <CenterCard>
        <div className="px-8 py-10 space-y-4">
          <span className="text-5xl">🌌</span>
          <p className="text-white font-semibold">{error ?? "Expedição não encontrada."}</p>
          <button onClick={() => router.push("/dashboard/cosmonauta/expedicoes")} className="text-sm px-4 py-2 rounded-xl"
            style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040" }}>
            ← Voltar às Expedições
          </button>
        </div>
      </CenterCard>
    );
  }

  const maxScore = Number(activity.max_score) || 100;
  const questions = activity.questions;
  const totalQ = questions.length;

  // ── Já entregue antes ─────────────────────────────────────
  if (!result && (activity.studentResult?.status === "completed" || activity.studentResult?.status === "late")) {
    const score = Number(activity.studentResult.final_score ?? 0);
    return (
      <CenterCard>
        <div className="px-8 py-8" style={{ background: "linear-gradient(135deg,#1b3a8f,#0a1638)" }}>
          <div className="text-5xl mb-3">✅</div>
          <h2 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>{activity.title}</h2>
          <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.6)" }}>
            Você já entregou esta expedição{activity.studentResult?.status === "late" ? " (com atraso)" : ""}.
          </p>
        </div>
        <div className="px-8 py-6 space-y-4">
          <p className="text-4xl font-black" style={{ color: "#f0c040", fontFamily: "'Space Grotesk',sans-serif" }}>
            {formatScore(score)} <span className="text-base font-semibold" style={{ color: "rgba(255,255,255,0.4)" }}>/ {formatScore(maxScore)}</span>
          </p>
          <button onClick={() => router.push("/dashboard/cosmonauta/expedicoes")}
            className="w-full py-4 rounded-2xl font-bold text-sm" style={GOLD_BUTTON}>
            🚀 Voltar às Expedições
          </button>
        </div>
      </CenterCard>
    );
  }

  // ── Resultado do envio ────────────────────────────────────
  if (result) {
    const pct = result.maxScore > 0 ? (result.finalScore / result.maxScore) * 100 : 0;
    const passed = pct >= 70;
    const color = passed ? "#34d399" : "#f87171";
    return (
      <CenterCard>
        <div className="px-8 py-8" style={{ background: passed ? "rgba(52,211,153,0.08)" : "rgba(248,113,113,0.08)" }}>
          <div className="text-6xl mb-3">{passed ? "🏆" : "📚"}</div>
          <h2 className="text-2xl font-bold" style={{ color, fontFamily: "'Space Grotesk',sans-serif" }}>
            {passed ? "Missão Concluída!" : "Continue Estudando!"}
          </h2>
          <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.5)" }}>{activity.title}</p>
        </div>
        <div className="px-8 py-6 space-y-4">
          <p className="text-4xl font-black" style={{ color, fontFamily: "'Space Grotesk',sans-serif" }}>
            {formatScore(result.finalScore)} <span className="text-base font-semibold" style={{ color: "rgba(255,255,255,0.4)" }}>/ {formatScore(result.maxScore)}</span>
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="py-3 rounded-xl" style={{ background: "rgba(255,255,255,0.04)" }}>
              <p className="text-xl font-bold" style={{ color: "#34d399" }}>{result.correctCount}/{result.totalQuestions}</p>
              <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>Acertos</p>
            </div>
            <div className="py-3 rounded-xl" style={{ background: "rgba(255,255,255,0.04)" }}>
              <p className="text-xl font-bold" style={{ color: "#f0c040" }}>+{result.coinsAwarded}</p>
              <p className="text-xs mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>Moedas</p>
            </div>
          </div>
          {result.late && (
            <p className="text-xs" style={{ color: "#f87171" }}>Entregue com atraso: a nota vale, mas sem moedas.</p>
          )}
          <button onClick={() => router.push("/dashboard/cosmonauta/expedicoes")}
            className="w-full py-4 rounded-2xl font-bold text-sm" style={GOLD_BUTTON}>
            🚀 Voltar às Expedições
          </button>
        </div>
      </CenterCard>
    );
  }

  // ── Tela inicial ──────────────────────────────────────────
  // Com tempo limite, o servidor marca o início; as questões chegam depois.
  const startCount = activity.questions.length || activity.question_count || 0;
  const resuming = activity.studentResult?.status === "in_progress" && !!activity.time_limit_minutes;
  async function begin() {
    if (!activity) return;
    setStartError(null);
    // Sem tempo limite ou continuando, as questões já vieram
    const restored = loadAnswers(activity.id, activity.questions);
    if (!activity.time_limit_minutes) { setAnswers(restored); setStarted(true); return; }
    if (resuming) {
      setAnswers(restored); setRemaining(activity.time_left_seconds ?? 0); setStarted(true); return; }
    setStarting(true);
    try {
      const r = await atividadesApi.iniciar(activity.id);
      await refetch();
      setRemaining(r.time_left_seconds ?? activity.time_limit_minutes * 60);
      setStarted(true);
    } catch (e) {
      setStartError(e instanceof Error ? e.message : "Não foi possível iniciar.");
    } finally {
      setStarting(false);
    }
  }
  if (!started) {
    return (
      <CenterCard>
        <div className="px-8 py-8" style={{ background: "linear-gradient(135deg,#1b3a8f,#0a1638)" }}>
          <div className="text-5xl mb-4">🚀</div>
          <h2 className="text-2xl font-bold text-white" style={{ fontFamily: "'Space Grotesk',sans-serif" }}>{activity.title}</h2>
          <span className="inline-block mt-2 px-3 py-1 rounded-full text-xs font-bold"
            style={{ background: activity.subject_color + "20", color: activity.subject_color, border: `1px solid ${activity.subject_color}40` }}>
            {activity.subject_name}
          </span>
        </div>
        <div className="px-8 py-6 space-y-4 text-left">
          <div className="grid grid-cols-3 gap-3 text-center">
            {[
              { icon: "❓", label: "Questões", value: startCount },
              { icon: "⭐", label: "Pontos",   value: formatScore(maxScore) },
              { icon: "⏱",  label: "Tempo",   value: activity.time_limit_minutes ? `${activity.time_limit_minutes} min` : "Livre" },
            ].map((s) => (
              <div key={s.label} className="py-3 rounded-2xl" style={{ background: "rgba(255,255,255,0.04)" }}>
                <div className="text-xl mb-1">{s.icon}</div>
                <p className="text-base font-bold text-white">{s.value}</p>
                <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>{s.label}</p>
              </div>
            ))}
          </div>
          {activity.description && (
            <div className="px-4 py-4 rounded-2xl" style={{ background: "rgba(240,192,64,0.06)", border: "1px solid rgba(240,192,64,0.15)" }}>
              <p className="text-xs font-semibold mb-1" style={{ color: "#f0c040" }}>📋 Instruções de Missão</p>
              <p className="text-sm" style={{ color: "rgba(255,255,255,0.6)", whiteSpace: "pre-line" }}>{activity.description}</p>
            </div>
          )}
          {(activity.coins_reward ?? 0) > 0 && (
            <p className="text-xs text-center" style={{ color: "#f0c040" }}>🪙 Vale {activity.coins_reward} moedas ao concluir</p>
          )}
          <p className="text-xs text-center" style={{ color: "rgba(255,255,255,0.4)" }}>
            Você só pode entregar uma vez.
          </p>
          {startCount === 0 ? (
            <p className="text-sm text-center" style={{ color: "#f87171" }}>Esta expedição ainda não tem questões.</p>
          ) : (
            <>
              {activity.time_limit_minutes ? (
                <p className="text-xs text-center" style={{ color: "rgba(255,255,255,0.5)" }}>
                  {resuming ? "O tempo continua contando de onde parou." : "O tempo começa a contar quando você clicar em Iniciar."}
                </p>
              ) : null}
              <button disabled={starting} onClick={() => void begin()}
                className="w-full py-4 rounded-2xl font-bold text-sm tracking-widest uppercase" style={GOLD_BUTTON}>
                {starting ? "Preparando…" : resuming ? "🚀 Continuar Expedição" : "🚀 Iniciar Expedição"}
              </button>
              {startError && <p className="text-sm text-center" style={{ color: "#f87171" }}>{startError}</p>}
            </>
          )}
        </div>
      </CenterCard>
    );
  }

  // ── Questões ──────────────────────────────────────────────
  const question = questions[current];
  const answeredCount = questions.filter((q) => answers[q.id]).length;
  const diff = DIFF_CONFIG[question.difficulty ?? "medio"] ?? DIFF_CONFIG.medio;
  const progress = (current / totalQ) * 100;
  const urgent = remaining !== null && remaining < 120;
  const timerDisplay = remaining !== null
    ? `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`
    : "";

  function choose(altId: string) {
    const next = { ...answers, [question.id]: altId };
    setAnswers(next);
    saveAnswers(id, next);
  }

  // V/F: os botões usam "v"/"f"; o servidor usa o id da alternativa
  const tfAlt = (letter: "V" | "F") => question.alternatives.find((a) => a.label.toUpperCase() === letter);
  const tfSelected = (() => {
    const chosen = answers[question.id];
    if (!chosen) return null;
    if (tfAlt("V")?.id === chosen) return "v";
    if (tfAlt("F")?.id === chosen) return "f";
    return null;
  })();

  function confirmAndSubmit() {
    const missing = totalQ - answeredCount;
    if (missing > 0 && !confirm(`Você deixou ${missing} questão(ões) sem resposta. Elas valem zero. Entregar mesmo assim?`)) return;
    if (missing === 0 && !confirm("Entregar a expedição? Depois de entregar não dá para refazer.")) return;
    submit();
  }

  return (
    <div className="flex flex-col h-full">
      {/* Cabeçalho */}
      <div className="px-6 py-4 shrink-0"
        style={{ background: "rgba(10,22,56,0.9)", borderBottom: "1px solid rgba(240,192,64,0.1)" }}>
        <div className="flex items-center justify-between gap-4 mb-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold truncate" style={{ color: activity.subject_color }}>{activity.subject_name}</p>
            <p className="text-sm font-bold text-white truncate">{activity.title}</p>
          </div>
          {remaining !== null && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl shrink-0"
              style={{ background: urgent ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.06)", border: `1px solid ${urgent ? "#f87171" : "rgba(255,255,255,0.1)"}` }}>
              <span className={urgent ? "animate-pulse" : ""}>⏱</span>
              <span className="text-sm font-bold font-mono" style={{ color: urgent ? "#f87171" : "#f0c040" }}>{timerDisplay}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex-1 h-2 rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
            <div className="h-2 rounded-full transition-all duration-500"
              style={{ width: `${progress}%`, background: "linear-gradient(90deg,#f0c040,#eab308)" }} />
          </div>
          <span className="text-xs shrink-0 font-semibold" style={{ color: "#f0c040" }}>{current + 1}/{totalQ}</span>
        </div>
        <div className="flex gap-1.5 mt-2 flex-wrap">
          {questions.map((q, i) => (
            <button key={q.id} onClick={() => setCurrent(i)}
              className="w-6 h-6 rounded-md text-xs font-bold transition-all duration-150"
              style={{
                background: i === current ? "#f0c040" : answers[q.id] ? "rgba(52,211,153,0.3)" : "rgba(255,255,255,0.08)",
                color:      i === current ? "#0a1638" : answers[q.id] ? "#34d399" : "rgba(255,255,255,0.4)",
              }}>
              {i + 1}
            </button>
          ))}
        </div>
      </div>

      {/* Questão */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-2xl mx-auto space-y-5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-1 rounded-full text-xs font-bold" style={{ background: diff.bg, color: diff.color }}>
              {diff.label}
            </span>
            <span className="ml-auto text-xs font-bold" style={{ color: "#f0c040" }}>{formatScore(Number(question.score))} pts</span>
          </div>

          {question.context && (
            <div className="px-5 py-4 rounded-2xl text-sm leading-relaxed"
              style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.75)", whiteSpace: "pre-line" }}>
              {question.context}
            </div>
          )}

          <p className="text-base font-semibold text-white leading-relaxed">{question.command}</p>

          {question.question_type === "verdadeiro_falso" ? (
            <TrueFalse
              selected={tfSelected}
              onSelect={(letter) => { const alt = tfAlt(letter === "v" ? "V" : "F"); if (alt) choose(alt.id); }}
              revealed={false}
              correctId=""
            />
          ) : (
            <MultipleChoice
              alternatives={question.alternatives.map((a) => ({ id: a.id, label: a.label, text: a.text, isCorrect: false, partialScore: 0 }))}
              selected={answers[question.id] ?? null}
              onSelect={choose}
              revealed={false}
            />
          )}

          {submitError && (
            <div role="alert" className="text-sm px-4 py-3 rounded-xl" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>
              {submitError}
              {/expedição foi alterada/.test(submitError) && (
                <button type="button" onClick={() => window.location.reload()}
                  className="block mt-3 px-4 py-2 rounded-xl text-xs font-bold" style={GOLD_BUTTON}>
                  🔄 Recarregar expedição
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Navegação */}
      <div className="px-6 py-4 shrink-0 flex items-center justify-between gap-3"
        style={{ background: "rgba(10,22,56,0.9)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <button onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0}
          className="px-5 py-3 rounded-xl text-sm font-semibold transition-all duration-150"
          style={{
            background: current === 0 ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.08)",
            color: current === 0 ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.7)",
            cursor: current === 0 ? "not-allowed" : "pointer",
          }}>
          ← Anterior
        </button>
        <span className="text-xs" style={{ color: "rgba(255,255,255,0.3)" }}>{answeredCount}/{totalQ} respondidas</span>
        {current < totalQ - 1 ? (
          <button onClick={() => setCurrent((c) => c + 1)}
            className="px-5 py-3 rounded-xl text-sm font-semibold transition-all duration-150"
            style={{ background: "rgba(240,192,64,0.15)", color: "#f0c040", border: "1px solid rgba(240,192,64,0.3)" }}>
            Próxima →
          </button>
        ) : (
          <button onClick={confirmAndSubmit} disabled={submitting}
            className="px-6 py-3 rounded-xl text-sm font-bold tracking-wide disabled:opacity-50" style={GOLD_BUTTON}>
            {submitting ? "Enviando…" : "🚀 Entregar"}
          </button>
        )}
      </div>
    </div>
  );
}
