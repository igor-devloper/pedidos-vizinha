"use client";

import { useEffect, useEffectEvent, type RefObject } from "react";

export type LugarGoogle = {
  endereco: string;
  bairro: string;
  cidade: string;
  placeId: string;
  latitude: number;
  longitude: number;
};

type Componente = { types: string[]; long_name: string };
type Autocomplete = {
  addListener: (evento: string, aoMudar: () => void) => { remove: () => void };
  getPlace: () => {
    place_id?: string;
    formatted_address?: string;
    address_components?: Componente[];
    geometry?: { location?: { lat: () => number; lng: () => number } };
  };
};
type JanelaGoogle = {
  google?: { maps?: { places?: { Autocomplete: new (campo: HTMLInputElement, opcoes: object) => Autocomplete } } };
};

/** Sugestões de endereço do Google no campo indicado. Sem a chave configurada, o campo segue como texto comum. */
export function useEnderecoGoogle(campo: RefObject<HTMLInputElement | null>, ligado: boolean, aoEscolher: (lugar: LugarGoogle) => void) {
  const escolher = useEffectEvent(aoEscolher);

  useEffect(() => {
    const chave = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!ligado || !chave) return;
    let ouvinte: { remove: () => void } | undefined;

    const ligar = () => {
      const places = (window as unknown as JanelaGoogle).google?.maps?.places;
      if (!places || !campo.current || ouvinte) return;
      const autocomplete = new places.Autocomplete(campo.current, {
        componentRestrictions: { country: "br" },
        fields: ["place_id", "formatted_address", "address_components", "geometry"],
        types: ["address"],
      });
      ouvinte = autocomplete.addListener("place_changed", () => {
        const lugar = autocomplete.getPlace();
        const parte = (tipo: string) => lugar.address_components?.find((item) => item.types.includes(tipo))?.long_name ?? "";
        escolher({
          endereco: lugar.formatted_address ?? "",
          bairro: parte("sublocality_level_1") || parte("sublocality") || parte("neighborhood"),
          cidade: parte("administrative_area_level_2"),
          placeId: lugar.place_id ?? "",
          latitude: lugar.geometry?.location?.lat() ?? 0,
          longitude: lugar.geometry?.location?.lng() ?? 0,
        });
      });
    };

    let script = document.querySelector<HTMLScriptElement>("script[data-vizinha-admin-google-maps]");
    if (!script) {
      script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(chave)}&libraries=places&language=pt-BR&region=BR`;
      script.async = true;
      script.dataset.vizinhaAdminGoogleMaps = "true";
      document.head.appendChild(script);
    }
    script.addEventListener("load", ligar);
    ligar();
    return () => {
      script.removeEventListener("load", ligar);
      ouvinte?.remove();
    };
  }, [campo, ligado]);
}
