"use client";

import React, { useState } from "react";
import { Plus, X } from "lucide-react";
import { LIMITES_EVENTO } from "@/lib/validarEvento";

// Ejes del evento como etiquetas. El valor se guarda igual que antes (un eje
// por línea) para no cambiar la base de datos ni la landing.
const L = LIMITES_EVENTO.pilares;

export const ejesDesdeTexto = (texto: string) =>
  texto.split(/\r?\n/).map((e) => e.trim()).filter(Boolean);

export default function EjesInput({ value, onChange, conError }: {
  value: string;
  onChange: (valor: string) => void;
  conError?: boolean;
}) {
  const ejes = ejesDesdeTexto(value);
  const [nuevo, setNuevo] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);

  const agregar = () => {
    const eje = nuevo.replace(/\s+/g, " ").trim();
    if (!eje) return;
    if (eje.length < L.minLinea || eje.length > L.maxLinea) return setAviso(`Cada eje debe tener entre ${L.minLinea} y ${L.maxLinea} caracteres.`);
    if (ejes.some((e) => e.toLowerCase() === eje.toLowerCase())) return setAviso("Ese eje ya está agregado.");
    if (ejes.length >= L.maxLineas) return setAviso(`Puedes agregar como máximo ${L.maxLineas} ejes.`);
    const resultado = [...ejes, eje].join("\n");
    if (resultado.length > L.maxTotal) return setAviso(`Los ejes no pueden superar ${L.maxTotal} caracteres en total.`);
    onChange(resultado);
    setNuevo("");
    setAviso(null);
  };
  const quitar = (i: number) => { onChange(ejes.filter((_, j) => j !== i).join("\n")); setAviso(null); };

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", minHeight: ejes.length ? undefined : 0, marginBottom: ejes.length ? "0.6rem" : 0 }}>
        {ejes.map((eje, i) => (
          <span key={eje + i} style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", borderRadius: 999, padding: "0.3rem 0.4rem 0.3rem 0.75rem", fontSize: "0.8rem", fontWeight: 600 }}>
            {eje}
            <button type="button" onClick={() => quitar(i)} aria-label={`Quitar ${eje}`}
              style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: 999, color: "#166534" }}>
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <input
          value={nuevo}
          maxLength={L.maxLinea}
          onChange={(e) => { setNuevo(e.target.value); setAviso(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); agregar(); } }}
          disabled={ejes.length >= L.maxLineas}
          placeholder={ejes.length >= L.maxLineas ? "Llegaste al máximo de ejes" : "Ej. Internacionalización"}
          style={{ flex: "1 1 220px", border: `1px solid ${conError || aviso ? "#dc2626" : "#e5e7eb"}`, borderRadius: 10, padding: "0.65rem 0.85rem", fontSize: "0.875rem", background: "#FAFAFA" }}
        />
        <button type="button" onClick={agregar} disabled={!nuevo.trim() || ejes.length >= L.maxLineas}
          style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", borderRadius: 10, padding: "0.65rem 1rem", fontSize: "0.85rem", fontWeight: 700, color: "#fff", background: "#449D3A", opacity: !nuevo.trim() || ejes.length >= L.maxLineas ? 0.5 : 1 }}>
          <Plus size={15} /> Agregar
        </button>
      </div>
      <p style={{ fontSize: 11, color: aviso ? "#dc2626" : "#9ca3af", marginTop: 4, fontWeight: aviso ? 600 : 400 }}>
        {aviso ?? `${ejes.length}/${L.maxLineas} ejes · escribe uno y pulsa Enter o «Agregar»`}
      </p>
    </div>
  );
}
