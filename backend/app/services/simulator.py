from datetime import date
import math
import random

from app.schemas import (
    SimulationRequest,
    SimulationResponse,
    SimulationSummary,
    SimulationYearPoint,
)


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    k = (len(sorted_vals) - 1) * p
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return sorted_vals[int(k)]
    return sorted_vals[f] * (c - k) + sorted_vals[c] * (k - f)


def run_long_term_simulation(req: SimulationRequest) -> SimulationResponse:
    """
    Simulate long-term wealth accumulation using both deterministic compounding
    and Geometric Brownian Motion Monte Carlo paths (monthly steps),
    reporting both nominal and inflation-adjusted (real) values in BRL.
    """
    years = req.years
    n_sims = req.simulations
    base_year = date.today().year

    r_nom_ann = req.expected_annual_return_pct / 100.0
    infl_ann = req.annual_inflation_pct / 100.0
    vol_ann = req.annual_volatility_pct / 100.0
    contrib_growth_ann = req.annual_contribution_growth_pct / 100.0

    r_nom_m = (1.0 + r_nom_ann) ** (1.0 / 12.0) - 1.0
    infl_m = (1.0 + infl_ann) ** (1.0 / 12.0) - 1.0
    expected_real_ann = (((1.0 + r_nom_ann) / (1.0 + infl_ann)) - 1.0) * 100.0

    # Monthly GBM drift & sigma for log-normal monthly returns
    mu_m = math.log(1.0 + r_nom_ann) / 12.0
    sigma_m = vol_ann / math.sqrt(12.0)
    drift_m = mu_m - 0.5 * (sigma_m ** 2)

    # Deterministic seed so identical parameters produce stable, reproducible charts
    rng = random.Random(42)

    # Track paths: sim_balances[s] = current nominal balance of path s
    sim_balances = [float(req.initial_patrimony_brl)] * n_sims
    det_balance = float(req.initial_patrimony_brl)
    invested_nominal = float(req.initial_patrimony_brl)
    invested_real = float(req.initial_patrimony_brl)
    cpi = 1.0

    target_patrimony_real = (
        (req.target_monthly_income_brl * 12.0) / (req.safe_withdrawal_rate_pct / 100.0)
        if req.target_monthly_income_brl > 0
        else 0.0
    )

    points: list[SimulationYearPoint] = [
        SimulationYearPoint(
            year=0,
            calendar_year=base_year,
            invested_nominal_brl=round(invested_nominal, 2),
            invested_real_brl=round(invested_real, 2),
            deterministic_nominal_brl=round(det_balance, 2),
            deterministic_real_brl=round(det_balance, 2),
            p10_real_brl=round(det_balance, 2),
            p50_real_brl=round(det_balance, 2),
            p90_real_brl=round(det_balance, 2),
            p10_nominal_brl=round(det_balance, 2),
            p50_nominal_brl=round(det_balance, 2),
            p90_nominal_brl=round(det_balance, 2),
        )
    ]

    fire_year_p50: int | None = 0 if (target_patrimony_real > 0 and det_balance >= target_patrimony_real) else None

    for y in range(1, years + 1):
        monthly_contrib = req.monthly_contribution_brl * ((1.0 + contrib_growth_ann) ** (y - 1))

        for _m in range(12):
            cpi *= 1.0 + infl_m
            invested_nominal += monthly_contrib
            invested_real += monthly_contrib / cpi
            det_balance = det_balance * (1.0 + r_nom_m) + monthly_contrib

            if sigma_m > 1e-9:
                for s in range(n_sims):
                    z = rng.gauss(0.0, 1.0)
                    growth_factor = math.exp(drift_m + sigma_m * z)
                    sim_balances[s] = max(0.0, sim_balances[s] * growth_factor + monthly_contrib)
            else:
                for s in range(n_sims):
                    sim_balances[s] = sim_balances[s] * (1.0 + r_nom_m) + monthly_contrib

        sorted_nom = sorted(sim_balances)
        p10_nom = _percentile(sorted_nom, 0.10)
        p50_nom = _percentile(sorted_nom, 0.50)
        p90_nom = _percentile(sorted_nom, 0.90)

        p10_real = p10_nom / cpi
        p50_real = p50_nom / cpi
        p90_real = p90_nom / cpi

        if fire_year_p50 is None and target_patrimony_real > 0 and p50_real >= target_patrimony_real:
            fire_year_p50 = y

        points.append(
            SimulationYearPoint(
                year=y,
                calendar_year=base_year + y,
                invested_nominal_brl=round(invested_nominal, 2),
                invested_real_brl=round(invested_real, 2),
                deterministic_nominal_brl=round(det_balance, 2),
                deterministic_real_brl=round(det_balance / cpi, 2),
                p10_real_brl=round(p10_real, 2),
                p50_real_brl=round(p50_real, 2),
                p90_real_brl=round(p90_real, 2),
                p10_nominal_brl=round(p10_nom, 2),
                p50_nominal_brl=round(p50_nom, 2),
                p90_nominal_brl=round(p90_nom, 2),
            )
        )

    final_real_paths = [val / cpi for val in sim_balances]
    if target_patrimony_real > 0:
        successes = sum(1 for v in final_real_paths if v >= target_patrimony_real)
        success_prob = (successes / n_sims) * 100.0
    else:
        success_prob = 100.0

    last = points[-1]
    swr = req.safe_withdrawal_rate_pct / 100.0
    income_p50_real = (last.p50_real_brl * swr) / 12.0
    income_p10_real = (last.p10_real_brl * swr) / 12.0

    summary = SimulationSummary(
        target_patrimony_real_brl=round(target_patrimony_real, 2),
        final_invested_nominal_brl=last.invested_nominal_brl,
        final_invested_real_brl=last.invested_real_brl,
        final_p10_real_brl=last.p10_real_brl,
        final_p50_real_brl=last.p50_real_brl,
        final_p90_real_brl=last.p90_real_brl,
        final_p50_nominal_brl=last.p50_nominal_brl,
        compound_interest_real_brl=round(last.p50_real_brl - last.invested_real_brl, 2),
        estimated_monthly_income_p50_real_brl=round(income_p50_real, 2),
        estimated_monthly_income_p10_real_brl=round(income_p10_real, 2),
        success_probability_pct=round(success_prob, 1),
        fire_reached_year_p50=fire_year_p50,
        expected_real_return_pct=round(expected_real_ann, 2),
    )

    return SimulationResponse(summary=summary, points=points)
