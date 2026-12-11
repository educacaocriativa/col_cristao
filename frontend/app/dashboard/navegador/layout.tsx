"use client";

import DashboardLayout from "../_components/DashboardLayout";
import { type NavItem } from "../_components/SidebarNav";

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard/navegador",               label: "Centro de Navegação",  icon: "🧭" },
  { href: "/dashboard/navegador/turmas",         label: "Turmas e Módulos",     icon: "🚀" },
  { href: "/dashboard/navegador/desempenho",     label: "Desempenho",           icon: "📊" },
  { href: "/dashboard/navegador/pei",            label: "PEI",                  icon: "🤝" },
  { href: "/dashboard/navegador/materiais-adaptados", label: "Materiais Adaptados", icon: "🧩" },
  { href: "/dashboard/navegador/construtor-provas", label: "Construtor de provas", icon: "📝" },
  { href: "/dashboard/navegador/atividades",     label: "Expedições",           icon: "📋" },
  { href: "/dashboard/navegador/comunicados",    label: "Comunicados",          icon: "📢" },
  { href: "/dashboard/navegador/canal",          label: "Canal",                icon: "💬" },
  { href: "/dashboard/navegador/bncc",           label: "BNCC e Habilidades",   icon: "🎯" },
  { href: "/dashboard/navegador/livros",         label: "Meu Livro",            icon: "📖" },
];

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  "/dashboard/navegador":            { title: "Centro de Navegação",  subtitle: "Visão pedagógica da missão" },
  "/dashboard/navegador/turmas":     { title: "Turmas e Módulos",     subtitle: "Acompanhe todas as turmas" },
  "/dashboard/navegador/canal":      { title: "Canal",                subtitle: "Publicações das turmas e aprovação" },
  "/dashboard/navegador/desempenho": { title: "Desempenho",           subtitle: "Notas, frequência e alunos em atenção" },
  "/dashboard/navegador/pei":        { title: "PEI",                  subtitle: "Plano Educacional Individualizado" },
  "/dashboard/navegador/materiais-adaptados": { title: "Materiais Adaptados", subtitle: "PDFs adaptados por tipo de necessidade" },
  "/dashboard/navegador/construtor-provas": { title: "Construtor de provas", subtitle: "Monte a prova e imprima a folha do aluno e o gabarito" },
  "/dashboard/navegador/atividades": { title: "Expedições",           subtitle: "Atividades de todas as turmas" },
  "/dashboard/navegador/comunicados":{ title: "Comunicados",          subtitle: "Avisos e comunicações" },
  "/dashboard/navegador/bncc":       { title: "BNCC e Habilidades",   subtitle: "Mapeamento curricular" },
  "/dashboard/navegador/livros":     { title: "Meu Livro",            subtitle: "Material didático em PDF" },
};

export default function NavegadorLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardLayout
      allowedRoles={["pedagogico", "admin", "super_admin"]}
      navItems={NAV_ITEMS}
      pageTitles={PAGE_TITLES}
      fallbackTitleKey="/dashboard/navegador"
      loadingEmoji="🧭"
      loadingText="Calibrando instrumentos de navegação..."
    >
      {children}
    </DashboardLayout>
  );
}
