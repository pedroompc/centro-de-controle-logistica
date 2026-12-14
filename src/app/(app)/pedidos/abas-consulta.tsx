import Link from "next/link";

// Sub-páginas da Consulta de Pedidos: a lista de pedidos (335) e os romaneios.
const ABAS = [
  { href: "/pedidos", rotulo: "Pedidos" },
  { href: "/pedidos/romaneios", rotulo: "Romaneios" },
] as const;

export default function AbasConsulta({ atual }: { atual: "/pedidos" | "/pedidos/romaneios" }) {
  return (
    <nav className="mb-5 inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
      {ABAS.map((a) => (
        <Link
          key={a.href}
          href={a.href}
          aria-current={a.href === atual ? "page" : undefined}
          className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            a.href === atual ? "bg-[#141a4d] text-white shadow-sm" : "text-slate-500 hover:bg-slate-50 hover:text-[#141a4d]"
          }`}
        >
          {a.rotulo}
        </Link>
      ))}
    </nav>
  );
}
