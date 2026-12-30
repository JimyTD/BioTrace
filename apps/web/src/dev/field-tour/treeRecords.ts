import type {TreeCollectible} from '../../tree/treeModel'
import type {Specimen} from '../field-album/data'
import {isPet} from './model'

const paths: Record<string, [string, string?, string?, string?]> = {
  bird: ["Passeriformes", "Pycnonotidae", "Pycnonotus", "Pycnonotus jocosus"],
  butterfly: ["Lepidoptera", "Nymphalidae"],
  dragonfly: ["Odonata", "Libellulidae", "Crocothemis", "Crocothemis servilia"],
  squirrel: ["Rodentia", "Sciuridae"],
  mushroom: ["Agaricales"],
  dog: ["Carnivora", "Canidae", "Canis", "Canis lupus"],
  cat: ["Carnivora", "Felidae", "Felis", "Felis catus"],
};

function taxon(latin?: string, chinese?: string) {
  return { name_la: latin ?? null, name_zh: chinese || null };
}

export function collectible(item: Specimen): TreeCollectible {
  const [order, family, genus, species] = paths[item.id] ?? [];
  return {
    id: item.id,
    track: isPet(item) ? "pet" : "wild",
    taxonKey: species ?? item.scientific,
    commonName: item.name,
    scientificName: item.scientific,
    coverDisplayUrl: item.photo,
    taxonomy: {
      kingdom: taxon(), phylum: taxon(), class: taxon(),
      order: taxon(order, item.order), family: taxon(family, item.family),
      genus: taxon(genus), species: taxon(species, item.name),
    },
  };
}
