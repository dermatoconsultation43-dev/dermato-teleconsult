import { ValidationError } from "../../lib/errors.js";
import { consultationDraftSchema, type ConsultationDraftInput } from "../consultations/consultations.schemas.js";

// Un agent terrain peut saisir des dizaines de dossiers hors ligne pendant des jours
// avant de retrouver du réseau. Si un seul champ facultatif est mal formé (« aucun »
// dans l'email, « 65 kg » dans le poids, une date de naissance impossible), refuser
// tout le dossier le bloque pour toujours sur le téléphone : l'agent ne peut pas le
// corriger après coup, et le patient n'est plus là pour le ressaisir. On enregistre
// donc le dossier sans ces champs, et on garde leur valeur brute dans les notes pour
// que le dermatologue la voie quand même — rien n'est jeté.

const NOTES_MAX_LENGTH = 2000;

const FIELD_LABELS: Record<string, string> = {
  nomComplet: "Code / nom du patient",
  sexe: "Sexe",
  statutMatrimonial: "Statut matrimonial",
  age: "Âge",
  dateNaissance: "Date de naissance",
  ville: "Ville",
  profession: "Profession",
  telephoneContact: "Téléphone",
  emailContact: "Email",
  confirmationWhatsapp: "WhatsApp",
  poidsKg: "Poids (kg)",
  tailleCm: "Taille (cm)",
  temperatureC: "Température (°C)",
  motif: "Motif",
  dureeValeur: "Durée",
  dureeUnite: "Unité de durée",
  localisationPremieresLesions: "Localisation des premières lésions",
  demangeaison: "Démangeaisons",
  lesionZones: "Zones des lésions",
  entourageStatus: "Entourage",
  lesionTypes: "Aspect des lésions",
  availabilities: "Disponibilités",
  notesComplementaires: "Notes",
};

export interface SalvagedDraft {
  data: ConsultationDraftInput;
  // Noms des champs écartés — pour les logs, jamais leurs valeurs (données de santé).
  droppedFields: string[];
}

function describe(value: unknown): string {
  if (value === null || value === undefined) return "(vide ou illisible)";
  if (typeof value === "string") return value.trim() === "" ? "(vide)" : `« ${value.trim()} »`;
  return JSON.stringify(value);
}

function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

// Disponibilité enregistrée quand l'agent a coché « Autres plages » sans rien
// préciser, ou n'a rien coché : l'envoi final en exige au moins une (voir
// consultations.service.ts#submitConsultation et agent.service.ts#ensureWalkInAvailability).
export const UNSPECIFIED_AVAILABILITY = "Non précisé (saisie terrain)";

// Corrige les erreurs de saisie dont l'intention est sans ambiguïté, avant de
// valider : constatées en pratique sur des dizaines de dossiers terrain.
function normalizeFieldInput(body: unknown): unknown {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return body;
  const input: Record<string, unknown> = { ...(body as Record<string, unknown>) };

  // « 363 » tapé sans virgule pour 36,3 °C : aucune température corporelle
  // plausible ne s'écrit autrement avec trois chiffres.
  if (typeof input.temperatureC === "number" && input.temperatureC >= 300 && input.temperatureC <= 450) {
    input.temperatureC = input.temperatureC / 10;
  }

  if (Array.isArray(input.availabilities)) {
    input.availabilities = input.availabilities.map((choice) => {
      if (typeof choice !== "object" || choice === null) return choice;
      const { availabilityId, autrePrecision } = choice as { availabilityId?: unknown; autrePrecision?: unknown };
      const hasPrecision = typeof autrePrecision === "string" && autrePrecision.trim() !== "";
      return availabilityId || hasPrecision ? choice : { ...choice, autrePrecision: UNSPECIFIED_AVAILABILITY };
    });
  }
  return input;
}

export function salvageDraft(rawBody: unknown): SalvagedDraft {
  const body = normalizeFieldInput(rawBody);
  const strict = consultationDraftSchema.safeParse(body);
  if (strict.success) return { data: strict.data, droppedFields: [] };

  // Un corps qui n'est même pas un objet ne contient rien à récupérer.
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ValidationError("Corps de requête invalide.", strict.error.flatten());
  }

  const raw: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const droppedFields = Object.keys(strict.error.flatten().fieldErrors);
  const droppedValues = droppedFields.map((field) => [field, raw[field]] as const);
  for (const field of droppedFields) delete raw[field];

  const lenient = consultationDraftSchema.safeParse(raw);
  if (!lenient.success) {
    throw new ValidationError("Corps de requête invalide.", lenient.error.flatten());
  }

  const kept = droppedValues
    .filter(([, value]) => value !== undefined && value !== null && !(typeof value === "string" && value.trim() === ""))
    .map(([field, value]) => `${FIELD_LABELS[field] ?? field} : ${describe(value)}`);
  const data = { ...lenient.data };
  if (kept.length > 0) {
    const note = `Valeurs mal saisies, non enregistrées dans leur champ : ${kept.join(" ; ")}`;
    data.notesComplementaires = truncate([data.notesComplementaires, note].filter(Boolean).join("\n\n"), NOTES_MAX_LENGTH);
  }
  return { data, droppedFields };
}
