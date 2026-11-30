import { describe, expect, it } from "vitest";
import { salvageDraft } from "../src/modules/agent/salvageDraft.js";
import { ValidationError } from "../src/lib/errors.js";

// Pas de base de données : uniquement la règle « un champ mal saisi ne bloque pas
// tout le dossier, et sa valeur reste visible dans les notes ».
describe("Récupération d'un dossier agent mal saisi", () => {
  it("laisse passer un dossier correct sans rien toucher", () => {
    const result = salvageDraft({ nomComplet: "CAM_MMP0301", age: 34, emailContact: "awa@example.com" });

    expect(result.droppedFields).toEqual([]);
    expect(result.data).toEqual({ nomComplet: "CAM_MMP0301", age: 34, emailContact: "awa@example.com" });
  });

  it("écarte les champs invalides et garde leur valeur dans les notes", () => {
    const result = salvageDraft({
      nomComplet: "CAM_MMP0310",
      motif: "Plaques sur le cou",
      emailContact: "aucun",
      poidsKg: null, // "65 kg" devient NaN côté téléphone, puis null en JSON
      dateNaissance: "1990-13-45",
    });

    expect(result.droppedFields.sort()).toEqual(["dateNaissance", "emailContact", "poidsKg"]);
    expect(result.data.nomComplet).toBe("CAM_MMP0310");
    expect(result.data.motif).toBe("Plaques sur le cou");
    expect(result.data.emailContact).toBeUndefined();
    expect(result.data.notesComplementaires).toContain("Email : « aucun »");
    expect(result.data.notesComplementaires).toContain("Date de naissance : « 1990-13-45 »");
    // Une valeur vide ou illisible n'apporte rien : on ne l'ajoute pas aux notes.
    expect(result.data.notesComplementaires).not.toContain("Poids");
  });

  it("ajoute la note après celles de l'agent, sans dépasser la limite", () => {
    const result = salvageDraft({ notesComplementaires: "x".repeat(1990), emailContact: "pas d'email" });

    expect(result.data.notesComplementaires?.startsWith("x".repeat(1990))).toBe(true);
    expect(result.data.notesComplementaires?.length).toBeLessThanOrEqual(2000);
  });

  it("comprend « 363 » comme 36,3 °C et garde « Autres plages » sans précision", () => {
    const result = salvageDraft({ temperatureC: 363, availabilities: [{ autrePrecision: "" }] });

    expect(result.droppedFields).toEqual([]);
    expect(result.data.temperatureC).toBeCloseTo(36.3);
    expect(result.data.availabilities).toEqual([{ autrePrecision: "Non précisé (saisie terrain)" }]);
  });

  it("refuse toujours un corps qui n'est pas un dossier", () => {
    expect(() => salvageDraft("texte")).toThrow(ValidationError);
    expect(() => salvageDraft([1, 2])).toThrow(ValidationError);
  });
});
