import { validateResult } from './nfl-simulator.mjs';

export function createSimulationStore(api, host = window) {
  async function query(season) {
    const user = await api.waitUser();
    return {user,table:host.centralisSupabase.from('nfl_simulated_games'),season:Number(season)};
  }
  return {
    async load(season) {
      const q = await query(season);
      const {data,error} = await q.table.select('game_id,outcome,away_score,home_score').eq('user_id',q.user.id).eq('season',q.season);
      if (error) throw Error('Simulated results could not load. Try Refresh.');
      return Object.fromEntries((data || []).map(r => [r.game_id,validateResult(r)]));
    },
    async save(season, games, results, remainingOnly = false) {
      if (!results.length) return [];
      const q = await query(season), byId = new Map(games.map(g => [g.id,g]));
      const rows = results.map(r => {
        const game = byId.get(r.game_id);
        if (!game) throw Error('This game is not in the loaded schedule.');
        return {user_id:q.user.id,season:q.season,game_id:game.id,week:game.week,...validateResult(r),updated_at:new Date().toISOString()};
      });
      const {data,error} = await q.table.upsert(rows,{onConflict:'user_id,season,game_id',ignoreDuplicates:remainingOnly}).select('game_id');
      if (error || !remainingOnly && data?.length !== rows.length) throw Error('Simulation could not be saved. Your previous results are unchanged. Try again.');
      return (data || []).map(row=>row.game_id);
    },
    async reset(season, gameIds = null) {
      if (gameIds?.length === 0) return;
      const q = await query(season);
      let operation = q.table.delete().eq('user_id',q.user.id).eq('season',q.season);
      if (gameIds) operation = operation.in('game_id',gameIds);
      const {error} = await operation;
      if (error) throw Error('Simulation could not be reset. Try again.');
    }
  };
}
