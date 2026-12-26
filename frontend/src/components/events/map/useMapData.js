import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSessionWrite } from "../../../live/useSessionWrite";
import api from "../../../api/api";
import { queryKeys } from "../../../api/queryClient";
import { useOptionalAuth } from "../../../context/AuthContext";

const asArray = (data) => (Array.isArray(data) ? data : []);
const EMPTY = Object.freeze([]);

/**
 * One map list in the TanStack Query cache (L0): a background refetch keeps
 * the markers and routes on the map (no empty flash), the loading flag is true
 * only on the very first load, and a failed first load leaves an empty list
 * (behaviour kept from the pre-F8 map). A failed refetch keeps the data.
 */
function useMapList(queryKey, load) {
  const sessionWrite = useSessionWrite();
  const query = useQuery({ queryKey, queryFn: () => load().then(asArray) });
  const items = query.data ?? EMPTY;
  const loading = query.isPending && query.fetchStatus !== "idle";
  const setItems = useCallback(
    // SR-L36: a mutation answered after logout / instance switch writes nothing.
    (updater) => sessionWrite(queryKey, (prev) => updater(asArray(prev))),
    [sessionWrite, queryKey],
  );
  return [items, setItems, loading];
}

/** Saved routes and custom points of the map with their CRUD actions. */
export function useMapData() {
  const instanceId = useOptionalAuth()?.user?.instanceId;
  const routesKey = useMemo(() => queryKeys.mapRoutes(instanceId), [instanceId]);
  const pointsKey = useMemo(() => queryKeys.mapPoints(instanceId), [instanceId]);
  const [routes, setRoutes, loadingRoutes] = useMapList(routesKey, () => api.getRoutes());
  const [points, setPoints, loadingPoints] = useMapList(pointsKey, () => api.getMapPoints());

  const createRoute = async (routeData) => {
    const saved = await api.createRoute(routeData);
    setRoutes((prev) => [...prev, saved]);
    return saved;
  };

  const updateRoute = async (routeId, routeData) => {
    const updated = await api.updateRoute(routeId, routeData);
    setRoutes((prev) => prev.map((route) => (route.id === routeId ? { ...route, ...updated } : route)));
    return updated;
  };

  const deleteRoute = async (routeId) => {
    await api.deleteRoute(routeId);
    setRoutes((prev) => prev.filter((route) => route.id !== routeId));
  };

  const savePoint = async (id, payload) => {
    if (id != null) {
      const updated = await api.updateMapPoint(id, payload);
      setPoints((prev) => prev.map((point) => (point.id === id ? updated : point)));
    } else {
      const created = await api.createMapPoint(payload);
      setPoints((prev) => [created, ...prev]);
    }
  };

  const deletePoint = async (id) => {
    await api.deleteMapPoint(id);
    setPoints((prev) => prev.filter((point) => point.id !== id));
  };

  return {
    routes,
    loadingRoutes,
    points,
    loadingPoints,
    createRoute,
    updateRoute,
    deleteRoute,
    savePoint,
    deletePoint,
  };
}
