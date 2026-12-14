import { useEffect, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { getCatalogue, workspaceError } from '../shared/workspaceApi';
import { ErrorState, LoadingState } from '../shared/WorkspaceUI';
import { parseServiceId, serviceMasterPath } from '../shared/serviceId';

export default function LegacyMasterRoute({ section }: { section: 'basic' | 'variants' | 'pricing' }) {
  const [params] = useSearchParams();
  const { id } = useParams();
  const variantId = parseServiceId(params.get('variant_id') || params.get('variantId') || (section === 'variants' ? id : null));
  const serviceId = parseServiceId(params.get('service_id') || params.get('serviceId') || (section === 'basic' ? id : null));
  const [parent, setParent] = useState<{ variant: number; service: number } | null>(null);
  const [failure, setFailure] = useState<{ variant: number; message: string } | null>(null);
  useEffect(() => {
    if (!variantId || serviceId) return;
    let active = true;
    void getCatalogue('variants', { id: variantId, limit: 1 }).then(({ rows }) => {
      if (!active) return;
      const service = parseServiceId(rows[0]?.service_id);
      if (service) setParent({ variant: variantId, service });
      else setFailure({ variant: variantId, message: 'This variant is unavailable in the In-House workspace.' });
    }, err => { if (active) setFailure({ variant: variantId, message: workspaceError(err) }); });
    return () => { active = false; };
  }, [serviceId, variantId]);

  const query = new URLSearchParams();
  const category = params.get('category_id');
  if (category) query.set('category_id', category);
  if (section !== 'basic') query.set('section', section);
  const target = serviceId || (parent?.variant === variantId ? parent.service : null);
  if (variantId && !target) {
    return <div className="sm-workspace">{failure?.variant === variantId ? <ErrorState title="Variant unavailable" message={failure.message} /> : <LoadingState />}</div>;
  }
  if (variantId) query.set('variant_id', String(variantId));
  const path = target ? serviceMasterPath(target)! : section === 'basic' && params.get('add') === '1' ? '/service/master/new' : '/service/master';
  return <Navigate replace to={{ pathname: path, search: query.toString() }} />;
}
