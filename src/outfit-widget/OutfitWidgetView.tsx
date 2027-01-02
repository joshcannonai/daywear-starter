import { useEffect, useRef } from 'react';
import type { OutfitWidgetPayload } from '../../platform/outfit-widget-data';
import { type OutfitWidgetHandle, type OutfitWidgetOptions, mountOutfitWidget } from './widget';

export interface OutfitWidgetViewProps {
  payload: OutfitWidgetPayload;
  onSave?: OutfitWidgetOptions['onSave'];
  notice?: string;
  wide?: boolean;
}

export function OutfitWidgetView({ payload, onSave, notice, wide }: OutfitWidgetViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<OutfitWidgetHandle | null>(null);
  const saveRef = useRef(onSave);
  const payloadRef = useRef(payload);
  const appliedPayload = useRef<OutfitWidgetPayload | null>(null);
  saveRef.current = onSave;
  payloadRef.current = payload;

  useEffect(() => {
    if (!hostRef.current) return;
    const handle = mountOutfitWidget(hostRef.current, {
      payload: payloadRef.current,
      notice,
      wide,
      onSave: saveRef.current ? selection => saveRef.current!(selection) : undefined,
    });
    handleRef.current = handle;
    appliedPayload.current = payloadRef.current;
    return () => {
      handle.destroy();
      handleRef.current = null;
      appliedPayload.current = null;
    };
    // Remount only when presentation options change; payload updates go through update().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice, wide, Boolean(onSave)]);

  useEffect(() => {
    // The mount effect already painted this payload. Updating again would hide the
    // figure behind the skeleton and flash the first frame.
    if (!handleRef.current || appliedPayload.current === payload) return;
    handleRef.current.update(payload);
    appliedPayload.current = payload;
  }, [payload]);

  return <div ref={hostRef} className="outfit-widget-host" />;
}
