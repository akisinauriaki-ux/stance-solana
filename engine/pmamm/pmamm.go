package pmamm

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"net/http"
	"strconv"
	"time"
)

const (
	// ProgramID is the live Solana Devnet deployment of EwanSpark/pmAMM.
	ProgramID = "EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV"

	// Scale matches EwanSpark/pmAMM constants.rs (SCALE = 10^12).
	Scale float64 = 1_000_000_000_000.0

	// RawTokenScale converts 6-decimal SPL raw units to human USDC (10^6).
	// EwanSpark/pmAMM stores liquidity_param = raw_collateral_u64 * SCALE (10^18 per 1.0 USDC).
	RawTokenScale float64 = 1_000_000.0

	// TokenScale converts 6-decimal SPL outcome tokens to raw units.
	TokenDecimals = 6

	// ProbScale represents probabilities in micro-units (1_000_000 = 100.0000%).
	ProbScale uint64 = 1_000_000

	maxRPCBodyBytes = 4 << 20 // 4 MiB safety cap on RPC responses
)

var (
	marketDiscriminator = anchorDiscriminator("account:Market")
	poolDiscriminator   = anchorDiscriminator("account:Pool")

	ErrInvalidDiscriminator = errors.New("pmamm: account discriminator mismatch")
	ErrAccountTooShort      = errors.New("pmamm: account data truncated")
	ErrInvalidBoolByte      = errors.New("pmamm: non-boolean byte (expected 0 or 1)")
	ErrZeroLiquidity        = errors.New("pmamm: effective liquidity is non-positive or non-finite")
	ErrAccountNotFound      = errors.New("pmamm: account not found on RPC")
)

func readInt64LE(b []byte) (int64, error) {
	var v int64
	if err := binary.Read(bytes.NewReader(b), binary.LittleEndian, &v); err != nil {
		return 0, err
	}
	return v, nil
}

func readInt32LE(b []byte) (int32, error) {
	var v int32
	if err := binary.Read(bytes.NewReader(b), binary.LittleEndian, &v); err != nil {
		return 0, err
	}
	return v, nil
}

func parseStrictBool(b byte) (bool, error) {
	switch b {
	case 0:
		return false, nil
	case 1:
		return true, nil
	default:
		return false, fmt.Errorf("%w: got 0x%02x", ErrInvalidBoolByte, b)
	}
}

func anchorDiscriminator(preimage string) [8]byte {
	sum := sha256.Sum256([]byte(preimage))
	var out [8]byte
	copy(out[:], sum[:8])
	return out
}

// MarketDiscriminator returns the 8-byte Anchor discriminator for pm_amm::Market.
func MarketDiscriminator() [8]byte { return marketDiscriminator }

// PoolDiscriminator returns the 8-byte Anchor discriminator for pm_amm::Pool.
func PoolDiscriminator() [8]byte { return poolDiscriminator }

// Pubkey represents a 32-byte Solana public key.
type Pubkey [32]byte

// Base58 encodes the 32-byte Pubkey to canonical Solana Base58.
func (p Pubkey) Base58() string {
	return encodeBase58(p[:])
}

// Market mirrors EwanSpark/pmAMM state/market.rs exactly.
type Market struct {
	Authority      Pubkey
	YesMint        Pubkey
	NoMint         Pubkey
	CollateralMint Pubkey
	ResolutionTime int64
	Resolved       bool
	WinningOutcome bool // true = YES wins, false = NO wins
	OutcomeSet     bool
	MarketID       uint64
	Title          string
	Bump           uint8
}

// Pool mirrors EwanSpark/pmAMM state/pool.rs exactly.
type Pool struct {
	Market            Pubkey
	YesReserve        Pubkey
	NoReserve         Pubkey
	CollateralReserve Pubkey
	LPMint            Pubkey
	LiquidityParam    *big.Int // u128 scaled by 10^12
	InitialLiquidity  *big.Int // u128 scaled by 10^12
	CreationTime      int64
	MaturityTime      int64
	IsDynamic         bool
	TotalCollateral   uint64
	FeeBps            uint16
	Bump              uint8
}

// DecodeMarket parses raw Borsh bytes of a live EwanSpark/pmAMM Market account.
func DecodeMarket(data []byte) (*Market, error) {
	// Minimum fixed prefix: 8 + 32*4 + 8 + 1 + 1 + 1 + 8 + 4 = 159 bytes (+ 1 bump).
	if len(data) < 160 {
		return nil, fmt.Errorf("%w: got %d bytes, need >= 160", ErrAccountTooShort, len(data))
	}
	if !bytes.Equal(data[0:8], marketDiscriminator[:]) {
		return nil, ErrInvalidDiscriminator
	}
	var m Market
	copy(m.Authority[:], data[8:40])
	copy(m.YesMint[:], data[40:72])
	copy(m.NoMint[:], data[72:104])
	copy(m.CollateralMint[:], data[104:136])
	var err error
	if m.ResolutionTime, err = readInt64LE(data[136:144]); err != nil {
		return nil, fmt.Errorf("pmamm: market resolution_time: %w", err)
	}
	if m.Resolved, err = parseStrictBool(data[144]); err != nil {
		return nil, fmt.Errorf("pmamm: market resolved flag: %w", err)
	}
	if m.WinningOutcome, err = parseStrictBool(data[145]); err != nil {
		return nil, fmt.Errorf("pmamm: market winning_outcome flag: %w", err)
	}
	if m.OutcomeSet, err = parseStrictBool(data[146]); err != nil {
		return nil, fmt.Errorf("pmamm: market outcome_set flag: %w", err)
	}
	m.MarketID = binary.LittleEndian.Uint64(data[147:155])

	titleLenU32 := binary.LittleEndian.Uint32(data[155:159])
	if titleLenU32 > 1024 || int(titleLenU32) > len(data)-160 {
		return nil, fmt.Errorf("%w: invalid title length %d for buffer %d", ErrAccountTooShort, titleLenU32, len(data))
	}
	titleLen := int(titleLenU32)
	m.Title = string(data[159 : 159+titleLen])
	m.Bump = data[159+titleLen]
	return &m, nil
}

// DecodePool parses raw Borsh bytes of a live EwanSpark/pmAMM Pool account.
func DecodePool(data []byte) (*Pool, error) {
	// Exact size: 8 + 32*5 + 16 + 16 + 8 + 8 + 1 + 8 + 2 + 1 = 228 bytes.
	if len(data) < 228 {
		return nil, fmt.Errorf("%w: got %d bytes, need >= 228", ErrAccountTooShort, len(data))
	}
	if !bytes.Equal(data[0:8], poolDiscriminator[:]) {
		return nil, ErrInvalidDiscriminator
	}
	var p Pool
	copy(p.Market[:], data[8:40])
	copy(p.YesReserve[:], data[40:72])
	copy(p.NoReserve[:], data[72:104])
	copy(p.CollateralReserve[:], data[104:136])
	copy(p.LPMint[:], data[136:168])
	p.LiquidityParam = decodeU128LE(data[168:184])
	p.InitialLiquidity = decodeU128LE(data[184:200])
	var err error
	if p.CreationTime, err = readInt64LE(data[200:208]); err != nil {
		return nil, fmt.Errorf("pmamm: pool creation_time: %w", err)
	}
	if p.MaturityTime, err = readInt64LE(data[208:216]); err != nil {
		return nil, fmt.Errorf("pmamm: pool maturity_time: %w", err)
	}
	if p.IsDynamic, err = parseStrictBool(data[216]); err != nil {
		return nil, fmt.Errorf("pmamm: pool is_dynamic flag: %w", err)
	}
	p.TotalCollateral = binary.LittleEndian.Uint64(data[217:225])
	p.FeeBps = binary.LittleEndian.Uint16(data[225:227])
	p.Bump = data[227]
	return &p, nil
}

func decodeU128LE(b []byte) *big.Int {
	// Reverse little-endian 16 bytes into big-endian for big.Int.SetBytes.
	var be [16]byte
	for i := 0; i < 16; i++ {
		be[15-i] = b[i]
	}
	return new(big.Int).SetBytes(be[:])
}

// EffectiveLiquidity computes human-USDC L_eff(t) matching EwanSpark/pmAMM pool.rs
// (`liquidity = fixed_point::to_scaled(raw_collateral_u64)` -> human L = raw_L / (SCALE * 10^6)):
// Static:  L = liquidity_param / (10^12 * 10^6)
// Dynamic: L_eff(t) = (initial_liquidity / (10^12 * 10^6)) * sqrt((T - t) / (T - t_0))
func (p *Pool) EffectiveLiquidity(nowUnix int64) float64 {
	humanDiv := Scale * RawTokenScale
	if !p.IsDynamic {
		l := u128ToFloat(p.LiquidityParam) / humanDiv
		if math.IsNaN(l) || math.IsInf(l, 0) || l < 0 {
			return 0
		}
		return l
	}
	totalDuration := p.MaturityTime - p.CreationTime
	remaining := p.MaturityTime - nowUnix
	if totalDuration <= 0 || remaining <= 0 {
		return 0
	}
	l0 := u128ToFloat(p.InitialLiquidity) / humanDiv
	if math.IsNaN(l0) || math.IsInf(l0, 0) || l0 <= 0 {
		return 0
	}
	if remaining >= totalDuration {
		return l0
	}
	lEff := l0 * math.Sqrt(float64(remaining)/float64(totalDuration))
	if math.IsNaN(lEff) || math.IsInf(lEff, 0) || lEff < 0 {
		return 0
	}
	return lEff
}

func u128ToFloat(v *big.Int) float64 {
	if v == nil || v.Sign() <= 0 {
		return 0
	}
	f, _ := new(big.Float).SetInt(v).Float64()
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return f
}

// ImpliedYesProb computes P(YES) = Phi((y - x) / L_eff) from raw 6-decimal SPL reserve balances.
// Matches EwanSpark/pmAMM invariant.rs:76-83 where x = YES reserve, y = NO reserve.
func ImpliedYesProb(yesReserveRaw, noReserveRaw uint64, effectiveLiquidity float64) (float64, error) {
	if math.IsNaN(effectiveLiquidity) || math.IsInf(effectiveLiquidity, 0) || effectiveLiquidity <= 0 {
		return 0, ErrZeroLiquidity
	}
	x := float64(yesReserveRaw) / 1_000_000.0
	y := float64(noReserveRaw) / 1_000_000.0
	z := (y - x) / effectiveLiquidity
	if math.IsNaN(z) || math.IsInf(z, 0) {
		if math.IsInf(z, 1) {
			return 0.999999, nil
		}
		if math.IsInf(z, -1) {
			return 0.000001, nil
		}
		return 0, ErrZeroLiquidity
	}
	if z > 8.0 {
		return 0.999999, nil
	}
	if z < -8.0 {
		return 0.000001, nil
	}
	p := NormalCDF(z)
	if math.IsNaN(p) || math.IsInf(p, 0) {
		return 0, ErrZeroLiquidity
	}
	return math.Max(0.000001, math.Min(0.999999, p)), nil
}

// ImpliedYesProbE6 returns P(YES) scaled to micro-units [1, 999_999].
func ImpliedYesProbE6(yesReserveRaw, noReserveRaw uint64, effectiveLiquidity float64) (uint64, error) {
	p, err := ImpliedYesProb(yesReserveRaw, noReserveRaw, effectiveLiquidity)
	if err != nil {
		return 0, err
	}
	scaled := uint64(math.Round(p * float64(ProbScale)))
	if scaled < 1 {
		scaled = 1
	}
	if scaled >= ProbScale {
		scaled = ProbScale - 1
	}
	return scaled, nil
}

// NormalCDF computes the standard normal cumulative distribution function Phi(z).
func NormalCDF(z float64) float64 {
	return 0.5 * math.Erfc(-z/math.Sqrt2)
}

// Client is a lightweight Solana JSON-RPC client for reading live Devnet EwanSpark/pmAMM state.
// Uses a single shared http.Client across concurrent requests ([powerful_command_line_applications_in_go-p5-025]).
type Client struct {
	Endpoint   string
	HTTPClient *http.Client
}

// NewClient constructs a Solana RPC client targeting the given endpoint (defaulting to Devnet)
// with bounded connection pooling and explicit timeouts ([microservices_patterns-p2-013]).
func NewClient(endpoint string) *Client {
	if endpoint == "" {
		endpoint = "https://api.devnet.solana.com"
	}
	tr := &http.Transport{
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 6 * time.Second,
	}
	return &Client{
		Endpoint: endpoint,
		HTTPClient: &http.Client{
			Timeout:   8 * time.Second,
			Transport: tr,
		},
	}
}

// FetchSlot retrieves the current confirmed Solana slot.
func (c *Client) FetchSlot(ctx context.Context) (uint64, error) {
	reqPayload := rpcRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  "getSlot",
		Params:  []any{map[string]any{"commitment": "confirmed"}},
	}
	body, err := c.doRPC(ctx, reqPayload)
	if err != nil {
		return 0, err
	}
	var resp struct {
		Result uint64 `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return 0, fmt.Errorf("pmamm: decode slot: %w", err)
	}
	if resp.Error != nil {
		return 0, fmt.Errorf("pmamm: rpc error %d: %s", resp.Error.Code, resp.Error.Message)
	}
	return resp.Result, nil
}

type rpcRequest struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Method  string `json:"method"`
	Params  []any  `json:"params"`
}

// FetchAccountData retrieves raw base64-decoded account bytes via Solana getAccountInfo.
func (c *Client) FetchAccountData(ctx context.Context, pubkeyBase58 string) ([]byte, string, error) {
	reqPayload := rpcRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  "getAccountInfo",
		Params: []any{
			pubkeyBase58,
			map[string]any{"encoding": "base64", "commitment": "confirmed"},
		},
	}
	body, err := c.doRPC(ctx, reqPayload)
	if err != nil {
		return nil, "", err
	}
	var resp struct {
		Result struct {
			Value *struct {
				Data  []string `json:"data"`
				Owner string   `json:"owner"`
			} `json:"value"`
		} `json:"result"`
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, "", fmt.Errorf("pmamm: decode rpc response: %w", err)
	}
	if resp.Error != nil {
		return nil, "", fmt.Errorf("pmamm: rpc error %d: %s", resp.Error.Code, resp.Error.Message)
	}
	if resp.Result.Value == nil || len(resp.Result.Value.Data) == 0 {
		return nil, "", ErrAccountNotFound
	}
	raw, err := base64.StdEncoding.DecodeString(resp.Result.Value.Data[0])
	if err != nil {
		return nil, "", fmt.Errorf("pmamm: base64 decode: %w", err)
	}
	return raw, resp.Result.Value.Owner, nil
}

// FetchTokenBalance reads an SPL token account's raw uint64 amount via getTokenAccountBalance.
func (c *Client) FetchTokenBalance(ctx context.Context, tokenAccountBase58 string) (uint64, error) {
	reqPayload := rpcRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  "getTokenAccountBalance",
		Params: []any{
			tokenAccountBase58,
			map[string]any{"commitment": "confirmed"},
		},
	}
	body, err := c.doRPC(ctx, reqPayload)
	if err != nil {
		return 0, err
	}
	var resp struct {
		Result struct {
			Value struct {
				Amount string `json:"amount"`
			} `json:"value"`
		} `json:"result"`
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return 0, fmt.Errorf("pmamm: decode token balance: %w", err)
	}
	if resp.Error != nil {
		return 0, fmt.Errorf("pmamm: rpc error %d: %s", resp.Error.Code, resp.Error.Message)
	}
	return strconv.ParseUint(resp.Result.Value.Amount, 10, 64)
}

// FetchMarket reads and verifies a live EwanSpark/pmAMM Market account on Solana Devnet.
func (c *Client) FetchMarket(ctx context.Context, marketPubkey string) (*Market, error) {
	raw, owner, err := c.FetchAccountData(ctx, marketPubkey)
	if err != nil {
		return nil, err
	}
	if owner != ProgramID {
		return nil, fmt.Errorf("pmamm: unexpected market owner %s (want %s)", owner, ProgramID)
	}
	return DecodeMarket(raw)
}

// FetchPool reads and verifies a live EwanSpark/pmAMM Pool account on Solana Devnet.
func (c *Client) FetchPool(ctx context.Context, poolPubkey string) (*Pool, error) {
	raw, owner, err := c.FetchAccountData(ctx, poolPubkey)
	if err != nil {
		return nil, err
	}
	if owner != ProgramID {
		return nil, fmt.Errorf("pmamm: unexpected pool owner %s (want %s)", owner, ProgramID)
	}
	return DecodePool(raw)
}

// LiveSnapshot summarizes live Devnet pm-AMM state for a single market + pool pair.
type LiveSnapshot struct {
	MarketPubkey       string  `json:"marketPubkey"`
	PoolPubkey         string  `json:"poolPubkey"`
	MarketID           uint64  `json:"marketId"`
	Title              string  `json:"title"`
	ResolutionTime     int64   `json:"resolutionTime"`
	Resolved           bool    `json:"resolved"`
	WinningOutcome     bool    `json:"winningOutcome"`
	OutcomeSet         bool    `json:"outcomeSet"`
	YesReserveRaw      uint64  `json:"yesReserveRaw"`
	NoReserveRaw       uint64  `json:"noReserveRaw"`
	EffectiveLiquidity float64 `json:"effectiveLiquidity"`
	ProbYesE6          uint64  `json:"probYesE6"`
	FetchedAtUnix      int64   `json:"fetchedAtUnix"`
}

// FetchLiveSnapshot reads Market + Pool + YES/NO SPL reserves from Devnet and computes live Gaussian P(YES).
func (c *Client) FetchLiveSnapshot(ctx context.Context, marketPubkey, poolPubkey string) (*LiveSnapshot, error) {
	m, err := c.FetchMarket(ctx, marketPubkey)
	if err != nil {
		return nil, err
	}
	p, err := c.FetchPool(ctx, poolPubkey)
	if err != nil {
		return nil, err
	}
	yesBal, err := c.FetchTokenBalance(ctx, p.YesReserve.Base58())
	if err != nil {
		return nil, err
	}
	noBal, err := c.FetchTokenBalance(ctx, p.NoReserve.Base58())
	if err != nil {
		return nil, err
	}
	now := time.Now().Unix()
	lEff := p.EffectiveLiquidity(now)
	probE6, err := ImpliedYesProbE6(yesBal, noBal, lEff)
	if err != nil {
		return nil, err
	}
	return &LiveSnapshot{
		MarketPubkey:       marketPubkey,
		PoolPubkey:         poolPubkey,
		MarketID:           m.MarketID,
		Title:              m.Title,
		ResolutionTime:     m.ResolutionTime,
		Resolved:           m.Resolved,
		WinningOutcome:     m.WinningOutcome,
		OutcomeSet:         m.OutcomeSet,
		YesReserveRaw:      yesBal,
		NoReserveRaw:       noBal,
		EffectiveLiquidity: lEff,
		ProbYesE6:          probE6,
		FetchedAtUnix:      now,
	}, nil
}

func (c *Client) doRPC(ctx context.Context, payload rpcRequest) ([]byte, error) {
	rawReq, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Endpoint, bytes.NewReader(rawReq))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("pmamm: rpc HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, maxRPCBodyBytes))
}

const base58Alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

func encodeBase58(input []byte) string {
	if len(input) == 0 {
		return ""
	}
	zeros := 0
	for zeros < len(input) && input[zeros] == 0 {
		zeros++
	}
	x := new(big.Int).SetBytes(input)
	base := big.NewInt(58)
	mod := new(big.Int)
	var chars []byte
	for x.Sign() > 0 {
		x.QuoRem(x, base, mod)
		chars = append(chars, base58Alphabet[mod.Int64()])
	}
	for i := 0; i < zeros; i++ {
		chars = append(chars, base58Alphabet[0])
	}
	// Reverse bytes in place.
	for i, j := 0, len(chars)-1; i < j; i, j = i+1, j-1 {
		chars[i], chars[j] = chars[j], chars[i]
	}
	return string(chars)
}
