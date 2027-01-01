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
  saveRef.current = onSave;

  useEffect(() => {
    if (!hostRef.current) return;
    const handle = mountOutfitWidget(hostRef.current, {
      payload,
      notice,
      wide,
      onSave: saveRef.current ? selection => saveRef.current!(selection) : undefined,
    });
    handleRef.current = handle;
    return () => {
      handle.destroy();
      handleRef.current = null;
    };
    // Remount only when presentation options change; payload updates go through update().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice, wide, Boolean(onSave)]);

  useEffect(() => {
    handleRef.current?.update(payload);
  }, [payload]);

  return <div ref={hostRef} className="outfit-widget-host" />;
}
