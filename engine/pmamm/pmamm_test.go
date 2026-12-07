package pmamm

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
)

func buildMockMarketBytes(title string, resTime int64, resolved, winYes, outcomeSet bool, id uint64) []byte {
	var buf []byte
	disc := MarketDiscriminator()
	buf = append(buf, disc[:]...)
	// 4 Pubkeys (authority, yes_mint, no_mint, collateral_mint)
	for k := 0; k < 4; k++ {
		var pk [32]byte
		pk[0] = byte(k + 1)
		buf = append(buf, pk[:]...)
	}
	var b8 [8]byte
	binary.LittleEndian.PutUint64(b8[:], uint64(resTime))
	buf = append(buf, b8[:]...)
	btoi := func(v bool) byte {
		if v {
			return 1
		}
		return 0
	}
	buf = append(buf, btoi(resolved), btoi(winYes), btoi(outcomeSet))
	binary.LittleEndian.PutUint64(b8[:], id)
	buf = append(buf, b8[:]...)

	var b4 [4]byte
	binary.LittleEndian.PutUint32(b4[:], uint32(len(title)))
	buf = append(buf, b4[:]...)
	buf = append(buf, []byte(title)...)
	buf = append(buf, 254) // bump
	return buf
}

func buildMockPoolBytes(lParam, lInit *big.Int, createT, matT int64, isDynamic bool, totalCol uint64, feeBps uint16) []byte {
	var buf []byte
	disc := PoolDiscriminator()
	buf = append(buf, disc[:]...)
	// 5 Pubkeys (market, yes_reserve, no_reserve, collateral_reserve, lp_mint)
	for k := 0; k < 5; k++ {
		var pk [32]byte
		pk[0] = byte(k + 10)
		buf = append(buf, pk[:]...)
	}
	appendU128LE := func(v *big.Int) {
		var le [16]byte
		be := v.Bytes()
		for i := 0; i < len(be) && i < 16; i++ {
			le[i] = be[len(be)-1-i]
		}
		buf = append(buf, le[:]...)
	}
	appendU128LE(lParam)
	appendU128LE(lInit)

	var b8 [8]byte
	binary.LittleEndian.PutUint64(b8[:], uint64(createT))
	buf = append(buf, b8[:]...)
	binary.LittleEndian.PutUint64(b8[:], uint64(matT))
	buf = append(buf, b8[:]...)
	if isDynamic {
		buf = append(buf, 1)
	} else {
		buf = append(buf, 0)
	}
	binary.LittleEndian.PutUint64(b8[:], totalCol)
	buf = append(buf, b8[:]...)
	var b2 [2]byte
	binary.LittleEndian.PutUint16(b2[:], feeBps)
	buf = append(buf, b2[:]...)
	buf = append(buf, 253) // bump
	return buf
}

func TestDecodeMarketAndPool(t *testing.T) {
	t.Parallel()
	rawM := buildMockMarketBytes("SOL Spot ETF Approved?", 1796750000, true, true, true, 42)
	m, err := DecodeMarket(rawM)
	if err != nil {
		t.Fatalf("DecodeMarket failed: %v", err)
	}
	if m.Title != "SOL Spot ETF Approved?" || m.MarketID != 42 || !m.Resolved || !m.WinningOutcome || !m.OutcomeSet || m.Bump != 254 {
		t.Fatalf("unexpected decoded market: %+v", m)
	}

	// Non-boolean flag bytes (0x02..0xFF) must be rejected identically to Rust pm_amm_reader.rs.
	for _, offset := range []int{144, 145, 146} {
		bad := append([]byte(nil), rawM...)
		bad[offset] = 2
		if _, err := DecodeMarket(bad); !errors.Is(err, ErrInvalidBoolByte) {
			t.Fatalf("offset %d: expected ErrInvalidBoolByte, got %v", offset, err)
		}
	}

	// Corrupt discriminator must be rejected.
	rawM[0] ^= 0xFF
	if _, err := DecodeMarket(rawM); err == nil {
		t.Fatalf("expected discriminator error")
	}

	// Pool decode + dynamic liquidity L_eff = L_0 * sqrt((T-t)/(T-t0)).
	// EwanSpark/pmAMM stores liquidity_param = raw_collateral_u64 * SCALE (1000 USDC = 1000 * 10^6 * 10^12).
	l0 := new(big.Int).Mul(big.NewInt(1_000_000_000), big.NewInt(1_000_000_000_000))
	rawP := buildMockPoolBytes(l0, l0, 1000, 2000, true, 50_000_000, 30)
	p, err := DecodePool(rawP)
	if err != nil {
		t.Fatalf("DecodePool failed: %v", err)
	}
	if !p.IsDynamic || p.FeeBps != 30 || p.TotalCollateral != 50_000_000 {
		t.Fatalf("unexpected decoded pool: %+v", p)
	}
	badP := append([]byte(nil), rawP...)
	badP[216] = 0xFF
	if _, err := DecodePool(badP); !errors.Is(err, ErrInvalidBoolByte) {
		t.Fatalf("expected ErrInvalidBoolByte for malformed pool is_dynamic, got %v", err)
	}

	// At t = 1750, remaining = 250 / 1000 = 0.25 -> sqrt(0.25) = 0.5 -> L_eff = 500.
	lEff := p.EffectiveLiquidity(1750)
	if math.Abs(lEff-500.0) > 1e-6 {
		t.Fatalf("expected L_eff=500.0, got %f", lEff)
	}
}

func TestImpliedYesProbMatchesGaussianCDF(t *testing.T) {
	t.Parallel()
	// Equal YES and NO reserves -> P(YES) = Phi(0) = 0.5.
	p, err := ImpliedYesProb(100_000_000, 100_000_000, 500.0)
	if err != nil {
		t.Fatalf("ImpliedYesProb failed: %v", err)
	}
	if math.Abs(p-0.5) > 1e-9 {
		t.Fatalf("expected 0.5, got %f", p)
	}

	// Fewer YES tokens (x=200, y=700, L=500 -> z = +1.0 -> Phi(1.0) = 0.841344746...).
	pHigh, err := ImpliedYesProb(200_000_000, 700_000_000, 500.0)
	if err != nil {
		t.Fatalf("ImpliedYesProb failed: %v", err)
	}
	if math.Abs(pHigh-0.841344746) > 1e-6 {
		t.Fatalf("expected Phi(1.0)~=0.841345, got %f", pHigh)
	}

	// Non-positive, NaN, and Inf liquidity must fail cleanly.
	for _, badL := range []float64{0, -10.0, math.NaN(), math.Inf(1), math.Inf(-1)} {
		if _, err := ImpliedYesProb(100, 100, badL); !errors.Is(err, ErrZeroLiquidity) {
			t.Fatalf("liquidity=%v: expected ErrZeroLiquidity, got %v", badL, err)
		}
	}

	// Near-expiry tiny L_eff must clamp cleanly without NaN/Inf.
	pClamp, err := ImpliedYesProb(100_000_000, 900_000_000, 1e-300)
	if err != nil || pClamp != 0.999999 {
		t.Fatalf("expected clean clamp 0.999999, got %v (err=%v)", pClamp, err)
	}
}

func TestDecodePythPriceV2(t *testing.T) {
	t.Parallel()
	buildPyth := func(level byte, price int64, conf uint64, expo int32) []byte {
		buf := make([]byte, 133)
		copy(buf[0:8], pythPriceUpdateV2Disc[:])
		buf[40] = level
		buf[41] = 0xef
		binary.LittleEndian.PutUint64(buf[73:81], uint64(price))
		binary.LittleEndian.PutUint64(buf[81:89], conf)
		binary.LittleEndian.PutUint32(buf[89:93], uint32(expo))
		binary.LittleEndian.PutUint64(buf[93:101], 1796633312)
		binary.LittleEndian.PutUint64(buf[125:133], 530208042)
		return buf
	}

	p, err := DecodePythPriceV2(buildPyth(1, 6271549599, 1049599, -8))
	if err != nil {
		t.Fatalf("DecodePythPriceV2 failed: %v", err)
	}
	if p.PriceE6 != 62_715_495 || p.PostedSlot != 530208042 {
		t.Fatalf("unexpected normalized Pyth price: %+v", p)
	}
	if _, err := DecodePythPriceV2(buildPyth(0, 6271549599, 1049599, -8)); !errors.Is(err, ErrPythNotFullyVerified) {
		t.Fatalf("expected ErrPythNotFullyVerified, got %v", err)
	}
	if _, err := DecodePythPriceV2(buildPyth(1, 10000, 300, -8)); !errors.Is(err, ErrPythConfidenceTooWide) {
		t.Fatalf("expected ErrPythConfidenceTooWide, got %v", err)
	}
	if _, err := DecodePythPriceV2(buildPyth(1, -5, 1, -8)); !errors.Is(err, ErrInvalidPythData) {
		t.Fatalf("expected ErrInvalidPythData on negative price, got %v", err)
	}
}

func FuzzDecodeMarket(f *testing.F) {
	f.Add(buildMockMarketBytes("SOL Spot ETF?", 1796750000, false, false, false, 1))
	f.Add([]byte{0, 1, 2, 3})
	f.Fuzz(func(t *testing.T, data []byte) {
		m, err := DecodeMarket(data)
		if err == nil && m == nil {
			t.Fatal("nil market with nil error")
		}
	})
}

func FuzzDecodePool(f *testing.F) {
	l0 := new(big.Int).Mul(big.NewInt(1_000), big.NewInt(1_000_000_000_000))
	f.Add(buildMockPoolBytes(l0, l0, 1000, 2000, true, 50_000_000, 30))
	f.Add([]byte{0, 1, 2, 3})
	f.Fuzz(func(t *testing.T, data []byte) {
		p, err := DecodePool(data)
		if err == nil {
			lEff := p.EffectiveLiquidity(1500)
			if math.IsNaN(lEff) || math.IsInf(lEff, 0) || lEff < 0 {
				t.Fatalf("invalid EffectiveLiquidity: %v", lEff)
			}
		}
	})
}

func TestRPCClientFetchLiveSnapshot(t *testing.T) {
	t.Parallel()
	rawM := buildMockMarketBytes("FOMC 25bps Cut?", 1800000000, false, false, false, 7)
	l0 := new(big.Int).Mul(big.NewInt(1_000_000_000), big.NewInt(1_000_000_000_000)) // 1000 USDC * 10^6 * 10^12
	rawP := buildMockPoolBytes(l0, l0, 1700000000, 2000000000, false, 100_000_000, 0)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req rpcRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch req.Method {
		case "getAccountInfo":
			key := req.Params[0].(string)
			var payload []byte
			if key == "MockMarketKey" {
				payload = rawM
			} else {
				payload = rawP
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      1,
				"result": map[string]any{
					"value": map[string]any{
						"owner": ProgramID,
						"data":  []string{base64.StdEncoding.EncodeToString(payload), "base64"},
					},
				},
			})
		case "getTokenAccountBalance":
			// Return YES=300 USDC, NO=700 USDC -> z=(700-300)/1000=+0.4 -> Phi(0.4)~=0.655422.
			key := req.Params[0].(string)
			amount := "700000000"
			var yesPk [32]byte
			yesPk[0] = 11 // second pubkey in buildMockPoolBytes
			if key == Pubkey(yesPk).Base58() {
				amount = "300000000"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      1,
				"result": map[string]any{
					"value": map[string]any{"amount": amount},
				},
			})
		}
	}))
	defer srv.Close()

	client := NewClient(srv.URL)
	snap, err := client.FetchLiveSnapshot(t.Context(), "MockMarketKey", "MockPoolKey")
	if err != nil {
		t.Fatalf("FetchLiveSnapshot failed: %v", err)
	}
	if snap.Title != "FOMC 25bps Cut?" || snap.MarketID != 7 {
		t.Fatalf("unexpected snapshot metadata: %+v", snap)
	}
	// Phi(0.4) ~= 0.655422 -> 655_422.
	if snap.ProbYesE6 < 655_000 || snap.ProbYesE6 > 656_000 {
		t.Fatalf("expected probYesE6 ~= 655422, got %d", snap.ProbYesE6)
	}
}
