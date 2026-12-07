export interface ProductSection {
  section_id: number;
  name: string;
  is_active: number;
}

export default function ProductSectionsDisplay({ sections = [] }: { sections?: ProductSection[] }) {
  return <div className="mb-5">
    <h3 className="mb-2 text-sm font-medium text-gray-700">Suitable for</h3>
    {sections.length ? <div className="flex flex-wrap gap-2">
      {sections.map(section => <span key={section.section_id} className="rounded-full bg-purple-50 px-3 py-1 text-sm text-purple-800">
        {section.name}{Number(section.is_active) === 0 ? " (inactive)" : ""}
      </span>)}
    </div> : <p className="text-sm text-gray-500">No sections assigned — general catalogue only.</p>}
  </div>;
}
