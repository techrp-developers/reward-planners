import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../../../common/api/api';
import { changedServiceReads, invalidateServiceReads, serviceNamespace, ServiceRefreshContext, type ServiceChange } from './serviceRefresh';

export function ServiceRefreshScope({ userId, children }: { userId: number; children: ReactNode }) {
  const client = useQueryClient();
  const scope = useMemo(() => ({ client, userId }), [client, userId]);
  const lifecycle = useRef(0);
  useEffect(() => {
    // A StrictMode remount (or a quick re-render) bumps the counter before the deferred
    // cleanup runs, so cached reads are cleared only when the workspace really unmounts
    // (sign-out, account change or leaving the Service Manager).
    const counter = lifecycle;
    const generation = ++counter.current;
    let active = true;
    const requests = new WeakSet();
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`${serviceNamespace}:${userId}`) : null;
    const refresh = (changes: ServiceChange[]) => {
      if (active) void invalidateServiceReads(client, userId, changes);
    };
    if (channel) channel.onmessage = ({ data }) => {
      if (Array.isArray(data)) refresh(data);
    };
    const request = api.interceptors.request.use(config => { requests.add(config); return config; });
    const response = api.interceptors.response.use(result => {
      if (active && requests.has(result.config)) {
        const changes = changedServiceReads(result.config.url || '', result.config.method || 'get', result.config.data, result.data);
        if (changes.length) {
          refresh(changes);
          channel?.postMessage(changes);
        }
      }
      return result;
    });
    return () => {
      active = false;
      channel?.close();
      api.interceptors.request.eject(request);
      api.interceptors.response.eject(response);
      queueMicrotask(() => {
        if (counter.current === generation) client.removeQueries({ queryKey: [serviceNamespace, userId] });
      });
    };
  }, [client, userId]);
  return <ServiceRefreshContext.Provider value={scope}>{children}</ServiceRefreshContext.Provider>;
}
